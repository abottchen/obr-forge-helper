import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach } from "vitest";
import {
  __battleStoreTestHooks,
  appendEntries,
  battleSummary,
  createBattle,
  deleteBattles,
  getOpenBattle,
  listBattles,
  type StoredRecord,
} from "../src/battleStore";
import type { BattleEntry } from "../src/battleTypes";

const record = (id: string, room = "r1"): StoredRecord => ({
  id,
  room,
  open: true, 
  mapItemId: null,
  frame: null,
});
const startOf = (id: string): BattleEntry => ({
  t: "T0",
  type: "battle-start",
  battle: id,
  map: null,
  grid: { type: "SQUARE", scale: "5ft", dpi: 150 },
});
const gone = (n: number): BattleEntry => ({ t: `T${n}`, type: "gone", ref: `t${n}` });
const end = (id: string): BattleEntry => ({
  t: "T9",
  type: "battle-end",
  battle: id,
  reason: "initiative-cleared",
});

describe("battleStore", () => {
  beforeEach(() => __battleStoreTestHooks.reset());

  it("round-trips a battle", async () => {
    await createBattle(record("a"), [startOf("a"), gone(1)]);
    expect(await listBattles()).toEqual([{ record: record("a"), entries: [startOf("a"), gone(1)] }]);
  });
  it("lists by start time, even when ids from the same second sort the other way", async () => {
    await createBattle(record("s-ffff"), [{ ...startOf("s-ffff"), t: "03.100" }]);
    await createBattle(record("s-0000"), [{ ...startOf("s-0000"), t: "03.900" }]);
    expect((await listBattles()).map((x) => x.record.id)).toEqual(["s-ffff", "s-0000"]);
  });
  it("keeps appended entries in order, per battle", async () => {
    await createBattle(record("a"), [startOf("a")]);
    await createBattle(record("b"), [startOf("b")]);
    await appendEntries("a", [gone(1), gone(2)]);
    await appendEntries("b", [gone(8)]);
    await appendEntries("a", [gone(3)]);
    const [a, b] = await listBattles();
    expect(a.entries).toEqual([startOf("a"), gone(1), gone(2), gone(3)]);
    expect(b.entries).toEqual([startOf("b"), gone(8)]);
  });
  it("closes a battle on battle-end", async () => {
    await createBattle(record("a"), [startOf("a")]);
    expect((await getOpenBattle("r1"))?.record.id).toBe("a");
    await appendEntries("a", [end("a")]);
    expect(await getOpenBattle("r1")).toBeNull();
    expect((await listBattles())[0].record.open).toBe(false);
  });
  it("returns the open battle, or null", async () => {
    expect(await getOpenBattle("r1")).toBeNull();
    await createBattle(record("2026-01"), [startOf("2026-01")]);
    await createBattle(record("2026-02"), [startOf("2026-02")]);
    expect((await getOpenBattle("r1"))?.record.id).toBe("2026-02");
  });
  it("creating a battle closes any left open, so they can be cleared", async () => {
    await createBattle(record("a"), [startOf("a")]);
    await createBattle(record("b"), [startOf("b")]);
    expect((await listBattles()).map((x) => x.record.open)).toEqual([false, true]);
  });
  it("keeps rooms apart: an open battle in one is not another's", async () => {
    await createBattle(record("a", "r1"), [startOf("a")]);
    await createBattle(record("b", "r2"), [startOf("b")]);
    expect((await getOpenBattle("r1"))?.record.id).toBe("a");
    expect((await getOpenBattle("r2"))?.record.id).toBe("b");
    expect(await battleSummary("r3")).toEqual({ count: 2, recording: false });
  });
  it("summarises", async () => {
    expect(await battleSummary("r1")).toEqual({ count: 0, recording: false });
    await createBattle(record("a"), [startOf("a")]);
    expect(await battleSummary("r1")).toEqual({ count: 1, recording: true });
    await appendEntries("a", [end("a")]);
    expect(await battleSummary("r1")).toEqual({ count: 1, recording: false });
  });
  it("deletes closed battles with their entries, and skips open ones", async () => {
    for (const id of ["a", "b", "c"]) await createBattle(record(id), [startOf(id)]);
    await deleteBattles(["a", "c", "missing"]);
    expect((await listBattles()).map((x) => x.record.id)).toEqual(["b", "c"]);
    // Recreating the id must not resurrect old entries.
    await createBattle(record("a"), [startOf("a")]);
    expect((await listBattles())[0].entries).toEqual([startOf("a")]);
  });
  it("rejects an append to an unknown battle and writes nothing", async () => {
    await expect(appendEntries("nope", [gone(1)])).rejects.toThrow("nope");
    await createBattle(record("nope"), [startOf("nope")]);
    expect((await listBattles())[0].entries).toEqual([startOf("nope")]);
  });
});
