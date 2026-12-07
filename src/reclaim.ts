import { combatantName, type ForgeItem } from "./forge";

export interface ReclaimPairing {
  player: string;
  unit: string;
}

export interface ReclaimPlan {
  playerId: string;
  itemIds: string[];
}

const norm = (s: string): string => s.trim().toLowerCase();

/**
 * Which tokens to give back to the paired player, and his live id.
 *
 * `players` is the party as OBR reports it (everyone but this client);
 * `selfId` is this client, the GM. A token is handed back only when its
 * owner is not connected, so a GM reassignment made while he's online
 * sticks. Two connected ids with his name is ambiguous (a refresh can
 * briefly list both connections): do nothing and wait for the next change.
 * Pure.
 */
export function planReclaim(
  items: ForgeItem[],
  players: { id: string; name: string }[],
  selfId: string,
  pairing: ReclaimPairing,
): ReclaimPlan | null {
  // One entry per connection: two tabs share an id and are still one player.
  const ids = new Set(
    players.filter((p) => norm(p.name) === norm(pairing.player)).map((p) => p.id),
  );
  if (ids.size !== 1) return null;
  const [playerId] = ids;
  const connected = new Set([selfId, ...players.map((p) => p.id)]);
  const unit = norm(pairing.unit);
  const itemIds = items
    .filter((i) => norm(combatantName(i)) === unit && !connected.has(i.createdUserId))
    .map((i) => i.id);
  return itemIds.length > 0 ? { playerId, itemIds } : null;
}
