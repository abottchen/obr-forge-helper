import { parseHp } from "./autoRemove";
import { describeMap, frameOf, isOnMap, pickBattleMap, toMapPoint, tokenCells } from "./battleGeometry";
import type { BattleEntry, BattleRecord, GridInfo, MapFrame, SceneItem, Vec } from "./battleTypes";
import { F_HP, F_INIT, F_ON_LIST } from "./constants";
import { combatantName } from "./forge";

/** Image pixels. Smaller changes are rounding or snapping noise, not moves. */
const MOVE_THRESHOLD = 0.5;

export interface TrackedToken {
  ref: string;
  at: Vec;
  hp: number | null;
  init: number | null;
  gone: boolean;
}

export interface BattleState {
  id: string;
  mapItemId: string | null;
  mapName: string | null;
  frame: MapFrame | null;
  /** By OBR item id. Never shrinks: a deleted token is marked gone. */
  tokens: Map<string, TrackedToken>;
  /** A non-zero init has been seen, so "nobody has one" now means the end. */
  armed: boolean;
  paused: boolean;
  ended: boolean;
}

interface StepResult {
  state: BattleState;
  entries: BattleEntry[];
}

export function newBattleId(now: Date): string {
  const suffix = Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0");
  return `${now.toISOString().slice(0, 19).replace(/:/g, "-")}-${suffix}`;
}

function isListed(item: SceneItem): boolean {
  return item.metadata[F_ON_LIST] === true;
}

/**
 * Forge's init, or null when unrolled. An off-list token's init is stale:
 * Forge's "Clear list" deletes `on-list` and leaves `init` behind.
 */
function readInit(item: SceneItem): number | null {
  const raw = item.metadata[F_INIT];
  return isListed(item) && typeof raw === "number" && raw !== 0 ? raw : null;
}

function qualifies(item: SceneItem, frame: MapFrame | null): boolean {
  if (isListed(item)) return true;
  return item.layer === "CHARACTER" && frame !== null && isOnMap(item.position, frame);
}

/** One past the highest in use: a count could repeat one if a save was lost. */
function nextRef(tokens: Map<string, TrackedToken>): string {
  let max = 0;
  for (const { ref } of tokens.values()) max = Math.max(max, Number(ref.slice(1)));
  return `t${max + 1}`;
}

/** Track a new or returning token. Mutates `tokens`, which the caller owns. */
function addToken(
  tokens: Map<string, TrackedToken>,
  item: SceneItem,
  frame: MapFrame | null,
  t: string,
): BattleEntry {
  const known = tokens.get(item.id);
  const token: TrackedToken = {
    ref: known?.ref ?? nextRef(tokens),
    at: toMapPoint(item.position, frame),
    hp: parseHp(item.metadata[F_HP]) ?? known?.hp ?? null,
    init: readInit(item) ?? known?.init ?? null,
    gone: false,
  };
  tokens.set(item.id, token);
  return {
    t,
    type: "token",
    ref: token.ref,
    itemId: item.id,
    name: combatantName(item),
    at: token.at,
    hp: token.hp,
    init: token.init,
    cells: tokenCells(item),
    image: item.image?.url ?? null,
  };
}

export function startBattle(
  id: string,
  items: SceneItem[],
  grid: GridInfo,
  t: string,
): StepResult & { record: BattleRecord } {
  const map = pickBattleMap(items, grid.dpi);
  const frame = map && frameOf(map, grid.dpi);
  const mapItemId = map?.id ?? null;
  const tokens = new Map<string, TrackedToken>();
  const entries: BattleEntry[] = [
    { t, type: "battle-start", battle: id, map: map && frame && describeMap(map, frame), grid },
    ...items.filter((i) => qualifies(i, frame)).map((i) => addToken(tokens, i, frame, t)),
  ];
  return {
    state: {
      id,
      mapItemId,
      mapName: map?.name ?? null,
      frame,
      tokens,
      armed: items.some((i) => readInit(i) !== null),
      paused: false,
      ended: false,
    },
    record: { id, open: true, mapItemId, frame },
    entries,
  };
}

/**
 * Whether these items are the battle's scene. The SDK exposes no scene id, so
 * the test is whether any token of the battle is here.
 */
export function isInScene(state: BattleState, items: SceneItem[]): boolean {
  return items.some((i) => state.tokens.has(i.id));
}

export function pauseBattle(state: BattleState, t: string): StepResult {
  if (state.paused || state.ended) return { state, entries: [] };
  return { state: { ...state, paused: true }, entries: [{ t, type: "pause" }] };
}

/** Compare a scene snapshot with the last known state. Pure. */
export function stepBattle(state: BattleState, items: SceneItem[], t: string): StepResult {
  if (state.ended) return { state, entries: [] };
  if (!isInScene(state, items)) return pauseBattle(state, t);

  const entries: BattleEntry[] = [];
  if (state.paused) entries.push({ t, type: "resume" });

  const map = items.find((i) => i.id === state.mapItemId);
  const frame = (map && state.frame && frameOf(map, state.frame.sceneDpi)) ?? state.frame;
  const tokens = new Map(state.tokens);

  for (const item of items) {
    const last = tokens.get(item.id);
    if (!last || last.gone) {
      if (last || qualifies(item, frame)) entries.push(addToken(tokens, item, frame, t));
      continue;
    }
    const next = { ...last };
    const at = toMapPoint(item.position, frame);
    if (Math.abs(at.x - last.at.x) > MOVE_THRESHOLD || Math.abs(at.y - last.at.y) > MOVE_THRESHOLD) {
      entries.push({ t, type: "move", ref: last.ref, from: last.at, to: at });
      next.at = at;
    }
    const hp = parseHp(item.metadata[F_HP]);
    if (hp !== null && hp !== last.hp) {
      entries.push({ t, type: "hp", ref: last.ref, from: last.hp, to: hp });
      next.hp = hp;
    }
    const init = readInit(item);
    if (init !== null && init !== last.init) {
      entries.push({ t, type: "init", ref: last.ref, from: last.init, to: init });
      next.init = init;
    }
    tokens.set(item.id, next);
  }

  const present = new Set(items.map((i) => i.id));
  for (const [id, token] of tokens) {
    if (token.gone || present.has(id)) continue;
    entries.push({ t, type: "gone", ref: token.ref });
    tokens.set(id, { ...token, gone: true });
  }

  const anyInit = items.some((i) => readInit(i) !== null);
  const ended = state.armed && !anyInit;
  if (ended) entries.push({ t, type: "battle-end", battle: state.id, reason: "initiative-cleared" });

  return {
    state: { ...state, frame, tokens, armed: state.armed || anyInit, paused: false, ended },
    entries,
  };
}

/**
 * Rebuild the state from what was saved, after a page refresh. A change whose
 * `token` entry failed to save is skipped; the next step logs that token anew.
 */
export function restoreBattle(record: BattleRecord, entries: BattleEntry[]): BattleState {
  const state: BattleState = {
    id: record.id,
    mapItemId: record.mapItemId,
    mapName: null,
    frame: record.frame,
    tokens: new Map(),
    armed: false,
    paused: false,
    ended: false,
  };
  const byRef = new Map<string, TrackedToken>();
  const patch = (ref: string, change: Partial<TrackedToken>) => {
    const token = byRef.get(ref);
    if (token) Object.assign(token, change);
  };
  for (const e of entries) {
    switch (e.type) {
      case "battle-start":
        state.mapName = e.map?.name ?? null;
        break;
      case "token": {
        const token = { ref: e.ref, at: e.at, hp: e.hp, init: e.init, gone: false };
        state.tokens.set(e.itemId, token);
        byRef.set(e.ref, token);
        if (e.init !== null) state.armed = true;
        break;
      }
      case "move":
        patch(e.ref, { at: e.to });
        break;
      case "hp":
        patch(e.ref, { hp: e.to });
        break;
      case "init":
        patch(e.ref, { init: e.to });
        state.armed = true;
        break;
      case "gone":
        patch(e.ref, { gone: true });
        break;
      case "pause":
        state.paused = true;
        break;
      case "resume":
        state.paused = false;
        break;
      case "battle-end":
        state.ended = true;
        break;
    }
  }
  return state;
}
