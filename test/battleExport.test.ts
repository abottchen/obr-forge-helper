import { describe, it, expect } from "vitest";
import { buildExport, exportFilename, initiativeSummary } from "../src/battleExport";
import type { BattleEntry } from "../src/battleTypes";

const tok = (ref: string, name: string, init: number | null): BattleEntry => ({
  t: "T0",
  type: "token",
  ref,
  itemId: `id-${ref}`,
  name,
  at: { x: 0, y: 0 },
  hp: null,
  init,
  cells: null,
  image: null,
});
const init = (ref: string, from: number | null, to: number): BattleEntry => ({
  t: "T1",
  type: "init",
  ref,
  from,
  to,
});

describe("initiativeSummary", () => {
  it("takes each token's first value, highest first, ties by name", () => {
    expect(
      initiativeSummary([
        tok("t1", "Zed", 12),
        tok("t2", "Goblin", null),
        tok("t3", "Abe", null),
        tok("t4", "Bystander", null),
        init("t2", null, 20),
        init("t3", null, 12),
        init("t2", 20, 3),
      ]),
    ).toEqual([
      { ref: "t2", init: 20 },
      { ref: "t3", init: 12 },
      { ref: "t1", init: 12 },
    ]);
  });
});

describe("buildExport", () => {
  it("wraps battles without internal record fields", () => {
    const entries = [tok("t1", "Zed", 12)];
    expect(
      buildExport(
        [{ record: { id: "b1", room: "r", open: true, mapItemId: "m", frame: null }, entries }],
        new Date("2026-12-26T04:00:00.000Z"),
      ),
    ).toEqual({
      format: "forge-helper-battle-log",
      version: 1,
      exportedAt: "2026-12-26T04:00:00.000Z",
      battles: [{ id: "b1", initiative: [{ ref: "t1", init: 12 }], entries }],
    });
  });
});

describe("exportFilename", () => {
  it("uses the local date, not UTC", () => {
    const local = {
      getFullYear: () => 2026,
      getMonth: () => 0,
      getDate: () => 5,
      toISOString: () => "2026-01-06T04:00:00.000Z",
    } as unknown as Date;
    expect(exportFilename(local)).toBe("forge-battles-2026-01-05.json");
  });
});
