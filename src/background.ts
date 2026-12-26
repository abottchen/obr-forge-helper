import OBR from "@owlbear-rodeo/sdk";
import { INTERNAL_ROLL_CHANNEL, INTERNAL_STATUS_CHANNEL, RECLAIM } from "./constants";
import type {
  InternalRollMessage,
  InternalStatusMessage,
  RollSpec,
} from "./types";
import { buildNotation } from "./notation";
import { rollViaDicePlus } from "./dicePlus";
import { readRoster, writeInit, removeFromBattle, type ForgeItem } from "./forge";
import { findNewlyDead, type HpMap, type Removal } from "./autoRemove";
import { resolveSession } from "./session";
import { planReclaim } from "./reclaim";
import { startBattleLog } from "./battleRecorder";

function status(msg: InternalStatusMessage): void {
  void OBR.broadcast
    .sendMessage(INTERNAL_STATUS_CHANNEL, msg, { destination: "LOCAL" })
    .catch(() => {
      /* the popover may be closed; status is advisory only */
    });
}

function notify(message: string): void {
  // No optional chaining: `notification.show` is non-optional in the SDK's
  // types, so `?.` here would only ever mask a genuine failure by
  // short-circuiting to a silent no-op — defeating the one channel the rest
  // of this module relies on to guarantee the user hears about a failure.
  OBR.notification.show(message, "ERROR").catch((err) => {
    console.warn("[forge-helper] notification.show failed", err);
  });
}

/**
 * Roll each spec in turn and write the result to Forge.
 *
 * Runs in the background page because dicex calls OBR.action.open() on every
 * roll, which unmounts the popover: a pipeline living there would die after
 * the first roll of a batch.
 *
 * Everything below is inside a single try/catch: resolveSession() and
 * readRoster() can throw just like the per-spec roll itself, and the popover
 * has already optimistically marked every requested row "rolling" before
 * this function is ever invoked. A throw here must still (a) reach the user
 * via notify() — the only channel guaranteed to exist, since the popover
 * that requested the roll is usually gone by the time it completes — and
 * (b) clear those rows' stuck "rolling" state via a status broadcast, or
 * their Roll buttons stay disabled for the rest of the session.
 */
export async function handleRolls(specs: RollSpec[]): Promise<void> {
  const failures: string[] = [];
  const settled = new Set<string>();

  try {
    const session = await resolveSession();

    for (const spec of specs) {
      // Re-read per roll so visibility is derived from live item data. A popover
      // rendered before a token was reassigned must not be able to make a
      // monster's roll public.
      const roster = await readRoster(session.gmId);
      const combatant = roster.find((c) => c.id === spec.itemId);
      if (!combatant) {
        const message = "no longer on the initiative list";
        failures.push(`${spec.itemId}: ${message}`);
        status({ itemId: spec.itemId, state: "error", message });
        settled.add(spec.itemId);
        continue;
      }

      status({ itemId: spec.itemId, state: "rolling" });
      try {
        const result = await rollViaDicePlus(
          buildNotation(spec.mode, spec.bonus),
          combatant.gmControlled ? "gm_only" : "everyone",
        );
        await writeInit(spec.itemId, result.totalValue);
        status({ itemId: spec.itemId, state: "ok" });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        failures.push(`${combatant.name}: ${message}`);
        status({ itemId: spec.itemId, state: "error", message });
      }
      settled.add(spec.itemId);
    }
  } catch (e) {
    // A dependency shared by the whole batch (resolveSession, readRoster)
    // threw outside the per-spec try above. Only the specs that never got a
    // status of their own are still stuck "rolling" in the popover.
    const message = e instanceof Error ? e.message : String(e);
    failures.push(`initiative roll failed: ${message}`);
    for (const spec of specs) {
      if (settled.has(spec.itemId)) continue;
      status({ itemId: spec.itemId, state: "error", message });
    }
  }

  if (failures.length > 0) {
    notify(`Initiative roll failed — ${failures.join("; ")}`);
  }
}

/**
 * Remove the given combatants from the Forge battle and tell the GM.
 * Notifications are local to this client, and only a GM client writes, so
 * players never see them.
 */
async function removeDead(dead: Removal[]): Promise<void> {
  const names = dead.map((d) => d.name).join(", ");
  try {
    if ((await OBR.player.getRole()) !== "GM") return;
  } catch (e) {
    // Role unknown: stay silent rather than show an error to a player.
    console.warn("[forge-helper] auto-remove: getRole failed", e);
    return;
  }
  try {
    await removeFromBattle(dead.map((d) => d.id));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.warn("[forge-helper] auto-remove failed", e);
    notify(`Auto-remove failed — ${names}: ${message}`);
    return;
  }
  OBR.notification.show(`Removed from battle (0 HP): ${names}`, "INFO").catch((err) => {
    console.warn("[forge-helper] notification.show failed", err);
  });
}

/**
 * Take GM-owned, non-party combatants out of the Forge battle when their HP
 * drops from above 0 to 0 or below. Event-driven: one items.onChange
 * subscription, no polling.
 *
 * The HP map is replaced synchronously inside the handler, before any await.
 * That is what stops our own removal write (which fires onChange again, HP
 * unchanged) from re-triggering. The startup seed from getItems() is skipped
 * if a change has already arrived, because it would be older than the map.
 */
export function startAutoRemove(): void {
  let hp: HpMap = new Map();
  let changed = false;

  OBR.scene.items.onChange((items) => {
    changed = true;
    const { dead, next } = findNewlyDead(
      hp,
      items as unknown as ForgeItem[],
      OBR.player.id,
    );
    hp = next;
    if (dead.length > 0) {
      void removeDead(dead).catch((e) =>
        console.warn("[forge-helper] removeDead failed", e),
      );
    }
  });

  OBR.scene.items
    .getItems()
    .then((items) => {
      if (changed) return;
      hp = findNewlyDead(new Map(), items as unknown as ForgeItem[], OBR.player.id).next;
    })
    .catch((e) => console.warn("[forge-helper] auto-remove seed failed", e));
}

async function reclaimOnce(): Promise<void> {
  if ((await OBR.player.getRole()) !== "GM") return;
  // getItems throws with no scene open; the readiness subscription reruns us.
  if (!(await OBR.scene.isReady())) return;
  const [players, items] = await Promise.all([
    OBR.party.getPlayers(),
    OBR.scene.items.getItems(),
  ]);
  const plan = planReclaim(
    items as unknown as ForgeItem[],
    players,
    OBR.player.id,
    RECLAIM,
  );
  if (!plan) return;
  try {
    // The same single write Forge's own owner picker makes.
    await OBR.scene.items.updateItems(plan.itemIds, (drafts: ForgeItem[]) => {
      for (const d of drafts) d.createdUserId = plan.playerId;
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.warn("[forge-helper] reclaim failed", e);
    notify(`Couldn't give ${RECLAIM.unit} back to ${RECLAIM.player}: ${message}`);
    return;
  }
  OBR.notification
    .show(`Gave ${RECLAIM.unit} back to ${RECLAIM.player}.`, "INFO")
    .catch((err) => console.warn("[forge-helper] notification.show failed", err));
}

/**
 * Give RECLAIM.unit back to RECLAIM.player whenever he (re)joins with a new
 * id. Runs on party change and scene ready, chained so runs never overlap.
 * GM client only.
 */
export function startReclaim(): void {
  let chain: Promise<void> = Promise.resolve();
  const run = () => {
    chain = chain
      .then(reclaimOnce)
      .catch((e) => console.warn("[forge-helper] reclaim run failed", e));
  };
  OBR.party.onChange(run);
  OBR.scene.onReadyChange((ready) => {
    if (ready) run();
  });
  run();
}

export function startBackground(): void {
  startAutoRemove();
  startReclaim();
  OBR.broadcast.onMessage(INTERNAL_ROLL_CHANNEL, (event) => {
    const msg = event.data as InternalRollMessage;
    if (!msg || !Array.isArray(msg.rolls) || msg.rolls.length === 0) return;
    // handleRolls is expected to swallow its own failures via notify()
    // above, but this .catch is the last line of defense against an
    // unhandled rejection if it ever doesn't.
    void handleRolls(msg.rolls).catch((e) =>
      console.warn("[forge-helper] handleRolls failed", e),
    );
  });
  startBattleLog();
}

OBR.onReady(() => {
  startBackground();
});
