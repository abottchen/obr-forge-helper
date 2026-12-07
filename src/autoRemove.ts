import { F_HP, F_IN_PARTY, F_ON_LIST } from "./constants";
import { combatantName, type ForgeItem } from "./forge";

/** Last known current HP per item id. Items with unknown HP are absent. */
export type HpMap = Map<string, number>;

export interface Removal {
  id: string;
  name: string;
}

/**
 * Forge's current HP as a number, or null when unknown. Blank strings are
 * unknown, not 0: `Number("")` is 0 and would otherwise read as a death.
 */
export function parseHp(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Which combatants just died, and the HP map to compare the next change
 * against.
 *
 * Only a transition counts: previous HP known and above 0, current HP at or
 * below 0. A token already at 0 at load, or added to the battle at 0, has no
 * such previous value. PCs are excluded by ownership (not the GM's) or by
 * Forge's party flag. Pure: `prev` is not modified.
 */
export function findNewlyDead(
  prev: HpMap,
  items: ForgeItem[],
  gmId: string,
): { dead: Removal[]; next: HpMap } {
  const next: HpMap = new Map();
  const dead: Removal[] = [];
  for (const item of items) {
    const hp = parseHp(item.metadata[F_HP]);
    const before = prev.get(item.id);
    if (hp === null) {
      // Unknown HP is never a trigger, but it must not erase the last known
      // value either: clearing the field and retyping 0 ("5" -> "" -> "0"),
      // or typing a negative ("4" -> "-" -> "-3"), passes through it.
      if (before !== undefined) next.set(item.id, before);
      continue;
    }
    next.set(item.id, hp);
    if (
      item.metadata[F_ON_LIST] === true &&
      before !== undefined &&
      before > 0 &&
      hp <= 0 &&
      item.createdUserId === gmId &&
      item.metadata[F_IN_PARTY] !== true
    ) {
      dead.push({ id: item.id, name: combatantName(item) });
    }
  }
  return { dead, next };
}
