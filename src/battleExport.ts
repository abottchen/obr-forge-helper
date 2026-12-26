import type { StoredBattle } from "./battleStore";
import type { BattleEntry } from "./battleTypes";

export interface BattleLogFile {
  format: "forge-helper-battle-log";
  version: 1;
  exportedAt: string;
  battles: {
    id: string;
    initiative: { ref: string; init: number }[];
    entries: BattleEntry[];
  }[];
}

/**
 * The opening initiative order: each token's first value, in Forge's own
 * order (highest first, ties by name). Rolls land one by one after the battle
 * starts, so this can only be worked out from the entries.
 */
export function initiativeSummary(entries: BattleEntry[]): { ref: string; init: number }[] {
  const first = new Map<string, number>();
  const names = new Map<string, string>();
  for (const e of entries) {
    if (e.type === "token") names.set(e.ref, e.name);
    const init = e.type === "token" ? e.init : e.type === "init" ? e.to : null;
    if (init !== null && "ref" in e && !first.has(e.ref)) first.set(e.ref, init);
  }
  const name = (ref: string) => names.get(ref) ?? "";
  return [...first]
    .map(([ref, init]) => ({ ref, init }))
    .sort((a, b) => b.init - a.init || name(a.ref).localeCompare(name(b.ref)));
}

export function buildExport(battles: StoredBattle[], now: Date): BattleLogFile {
  return {
    format: "forge-helper-battle-log",
    version: 1,
    exportedAt: now.toISOString(),
    battles: battles.map(({ record, entries }) => ({
      id: record.id,
      initiative: initiativeSummary(entries),
      entries,
    })),
  };
}

/** Local date: an evening game is often already tomorrow in UTC. */
export function exportFilename(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `forge-battles-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;
}

export function downloadJson(data: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
