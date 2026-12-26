import OBR from "@owlbear-rodeo/sdk";
import { holdRecorderLock, type RecorderLock } from "./battleLock";
import { appendEntries, createBattle, getOpenBattle } from "./battleStore";
import {
  isInScene,
  newBattleId,
  pauseBattle,
  restoreBattle,
  startBattle,
  stepBattle,
  type BattleState,
} from "./battleTracker";
import type { BattleEntry, GridInfo, SceneItem } from "./battleTypes";
import { INTERNAL_BATTLE_CHANGED_CHANNEL, INTERNAL_BATTLE_START_CHANNEL } from "./constants";

const now = () => new Date().toISOString();

function warn(what: string, e: unknown): void {
  console.warn(`[forge-helper] battle log: ${what}`, e);
}

function notify(message: string, variant: "INFO" | "ERROR"): void {
  OBR.notification.show(message, variant).catch((e) => warn("notification failed", e));
}

/** What to tell the GM once an entry is saved, or null for nothing. */
function noticeFor(entry: BattleEntry, mapName: string | null): string | null {
  const on = mapName === null ? "" : `: ${mapName}`;
  switch (entry.type) {
    case "battle-start":
      return `Battle log started${on || " (no map found)"}`;
    case "pause":
      return `Battle log paused${on}`;
    case "resume":
      return `Battle log resumed${on}`;
    case "battle-end":
      // Superseded: the new battle's own start notice says enough.
      return entry.reason === "superseded" ? null : `Battle log ended${on}`;
    default:
      return null;
  }
}

function announce(entries: BattleEntry[], mapName: string | null): void {
  for (const entry of entries) {
    const notice = noticeFor(entry, mapName);
    if (notice) notify(notice, "INFO");
    if (entry.type === "battle-start" || entry.type === "battle-end") {
      OBR.broadcast
        .sendMessage(INTERNAL_BATTLE_CHANGED_CHANNEL, {}, { destination: "LOCAL" })
        .catch((e) => warn("broadcast failed", e));
    }
  }
}

/**
 * Record battles into IndexedDB. GM client only, and only one tab per room.
 *
 * Snapshots are compared synchronously inside the onChange handler and the
 * results saved through one promise chain, so entries land in the order they
 * happened. It only reads the scene, and no failure here may reach the roll,
 * auto-remove or reclaim code.
 */
export function startBattleLog(): void {
  let state: BattleState | null = null;
  let holding = false;
  /** This page has seen the battle's tokens, so leaving the scene is news. */
  let live = false;

  // null until OBR first says. `sceneSeq` counts real scene changes and
  // `latest` is the newest onChange snapshot; reads that span an await check
  // both, so they never mix two scenes or go back in time.
  let ready: boolean | null = null;
  let sceneSeq = 0;
  let latest: { items: SceneItem[] } | null = null;

  let saving: Promise<void> = Promise.resolve();
  let restoring: Promise<void> = Promise.resolve();
  let starting: Promise<void> = Promise.resolve();
  let failedBattle: string | null = null;

  function save(
    battle: BattleState,
    entries: BattleEntry[],
    write: () => Promise<void>,
    onFail?: () => void,
  ): void {
    if (entries.length === 0) return;
    saving = saving
      .then(async () => {
        try {
          await write();
        } catch (e) {
          warn("save failed", e);
          onFail?.();
          if (failedBattle === battle.id) return;
          failedBattle = battle.id;
          const message = e instanceof Error ? e.message : String(e);
          notify(`Battle log isn't saving: ${message}`, "ERROR");
          return;
        }
        announce(entries, battle.mapName);
      })
      .catch((e) => warn("announce failed", e));
  }

  function append(battle: BattleState, entries: BattleEntry[]): void {
    save(battle, entries, () => appendEntries(battle.id, entries));
  }

  function step(items: SceneItem[]): void {
    if (!holding || !state) return;
    const result = stepBattle(state, items, now());
    append(result.state, result.entries);
    live = !result.state.paused;
    state = result.state.ended ? null : result.state;
  }

  /** The current scene's items, or null if there is no scene or it changed. */
  async function readScene(): Promise<SceneItem[] | null> {
    const seq = sceneSeq;
    const before = latest;
    const isReady = await OBR.scene.isReady();
    if (seq !== sceneSeq) return null;
    ready = isReady;
    if (!isReady) return null;
    const items = (await OBR.scene.items.getItems()) as unknown as SceneItem[];
    if (seq !== sceneSeq) return null;
    return latest && latest !== before ? latest.items : items;
  }

  async function restore(): Promise<void> {
    const stored = await getOpenBattle(OBR.room.id);
    if (!stored || !holding || state) return;
    state = restoreBattle(stored.record, stored.entries);
    const items = await readScene();
    if (items) step(items);
  }

  async function begin(): Promise<void> {
    if ((await OBR.player.getRole()) !== "GM") return;
    await ensureLock().take();
    await restoring;

    const seq = sceneSeq;
    const [dpi, scale, type] = await Promise.all([
      OBR.scene.grid.getDpi(),
      OBR.scene.grid.getScale(),
      OBR.scene.grid.getType(),
    ]);
    const items = await readScene();
    if (!items || seq !== sceneSeq || !holding) return;

    if (state && isInScene(state, items)) {
      step(items);
      return;
    }
    const t = now();
    if (state) {
      append(state, [{ t, type: "battle-end", battle: state.id, reason: "superseded" }]);
    }
    const grid: GridInfo = { type, scale: scale.raw, dpi };
    const { state: started, record, entries } = startBattle(newBattleId(new Date(t)), items, grid, t);
    const room = OBR.room.id;
    state = started;
    live = true;
    save(started, entries, () => createBattle({ ...record, room }, entries), () => {
      if (state?.id === started.id) state = null;
    });
  }

  let lock: RecorderLock | null = null;
  /** Call only once the role is known to be GM. */
  function ensureLock(): RecorderLock {
    lock ??= holdRecorderLock(
      OBR.room.id,
      () => {
        holding = true;
        restoring = restore().catch((e) => warn("restore failed", e));
      },
      () => {
        holding = false;
        state = null;
      },
    );
    return lock;
  }
  OBR.player
    .getRole()
    .then((role) => {
      if (role === "GM") ensureLock();
    })
    .catch((e) => warn("getRole failed", e));

  OBR.scene.items.onChange((items) => {
    try {
      latest = { items: items as unknown as SceneItem[] };
      if (ready) step(latest.items);
    } catch (e) {
      warn("change failed", e);
    }
  });

  OBR.scene.onReadyChange((isReady) => {
    try {
      if (isReady !== ready && ready !== null) sceneSeq++;
      ready = isReady;
      if (isReady) {
        readScene()
          .then((items) => items && step(items))
          .catch((e) => warn("scene read failed", e));
      } else if (holding && state && live) {
        const result = pauseBattle(state, now());
        state = result.state;
        live = false;
        append(result.state, result.entries);
      }
    } catch (e) {
      warn("scene change failed", e);
    }
  });

  OBR.broadcast.onMessage(INTERNAL_BATTLE_START_CHANNEL, () => {
    // One at a time, so a double click continues the battle it just started.
    starting = starting.then(begin).catch((e) => warn("start failed", e));
  });
}
