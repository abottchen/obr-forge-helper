import { describe, it, expect } from "vitest";
import {
  isInScene,
  newBattleId,
  pauseBattle,
  restoreBattle,
  startBattle,
  stepBattle,
  type BattleState,
} from "../src/battleTracker";
import type { BattleEntry, SceneItem } from "../src/battleTypes";
import { F_HP, F_INIT, F_NAME, F_ON_LIST } from "../src/constants";

const GRID = { type: "SQUARE", scale: "5ft", dpi: 150 };

// Scene (0,0) is image (200,300); 3 scene units are 1 image pixel.
function map(over: Partial<SceneItem> = {}): SceneItem {
  return {
    id: "m1",
    name: "Shrine",
    createdUserId: "gm-1",
    type: "IMAGE",
    layer: "MAP",
    zIndex: 1,
    position: { x: 0, y: 0 },
    rotation: 0,
    scale: { x: 1, y: 1 },
    metadata: {},
    image: { width: 878, height: 1099, url: "https://x/map.webp" },
    grid: { dpi: 50, offset: { x: 200, y: 300 } },
    ...over,
  };
}

interface Opts {
  x?: number;
  y?: number;
  hp?: unknown;
  init?: number;
  list?: boolean;
  over?: Partial<SceneItem>;
}
function token(id: string, o: Opts = {}): SceneItem {
  const metadata: Record<string, unknown> = { [F_NAME]: id.toUpperCase() };
  if (o.list ?? true) metadata[F_ON_LIST] = true;
  if (o.init !== undefined) metadata[F_INIT] = o.init;
  if (o.hp !== undefined) metadata[F_HP] = o.hp;
  return {
    ...map(),
    id,
    name: id,
    layer: "CHARACTER",
    position: { x: o.x ?? 0, y: o.y ?? 0 },
    image: { width: 280, height: 280, url: "https://x/t.webp" },
    grid: { dpi: 280, offset: { x: 140, y: 140 } },
    metadata,
    ...o.over,
  };
}

const start = (items: SceneItem[]) => startBattle("b1", items, GRID, "T0");
/** Step through snapshots, returning the final state and all entries logged after the start. */
function run(first: SceneItem[], ...rest: SceneItem[][]) {
  const s = start(first);
  let state: BattleState = s.state;
  const entries: BattleEntry[] = [];
  rest.forEach((items, i) => {
    const r = stepBattle(state, items, `T${i + 1}`);
    state = r.state;
    entries.push(...r.entries);
  });
  return { state, entries, record: s.record, all: [...s.entries, ...entries] };
}
const types = (e: BattleEntry[]) => e.map((x) => x.type);

describe("newBattleId", () => {
  it("is the UTC time plus a random suffix", () =>
    expect(newBattleId(new Date("2026-12-26T01:14:03.120Z"))).toMatch(
      /^2026-12-26T01-14-03-[0-9a-f]{4}$/,
    ));
});

describe("startBattle", () => {
  it("logs the map first, then every token with a ref", () => {
    const { entries, record } = start([
      map(),
      token("urida", { x: 150, hp: "38", init: 17 }),
      token("goblin"),
    ]);
    expect(entries[0]).toMatchObject({
      t: "T0",
      type: "battle-start",
      battle: "b1",
      map: { name: "Shrine", width: 878 },
      grid: GRID,
    });
    expect(entries[1]).toEqual({
      t: "T0",
      type: "token",
      ref: "t1",
      itemId: "urida",
      name: "URIDA",
      at: { x: 250, y: 300 },
      hp: 38,
      init: 17,
      cells: { x: 1, y: 1 },
      image: "https://x/t.webp",
    });
    expect(entries[2]).toMatchObject({ ref: "t2", hp: null, init: null });
    expect(record).toMatchObject({ id: "b1", open: true, mapItemId: "m1" });
  });

  it("includes only tokens on the initiative list, on the map or not", () => {
    const { entries } = start([
      map(),
      map({ id: "m2", position: { x: 90000, y: 0 } }),
      token("fighter"),
      token("bystander", { list: false }),
      token("listed-far", { x: 50000 }),
      token("mount", { over: { layer: "MOUNT" } }),
      token("other-room", { x: 90000, list: false }),
      token("crate", { list: false, over: { layer: "PROP" } }),
    ]);
    expect(entries.flatMap((e) => (e.type === "token" ? [e.itemId] : []))).toEqual([
      "fighter",
      "listed-far",
      "mount",
    ]);
  });

  it("records scene coordinates when there is no map", () => {
    const { entries, record } = start([token("a", { x: 150, y: 75 })]);
    expect(entries[0]).toMatchObject({ map: null });
    expect(entries[1]).toMatchObject({ at: { x: 150, y: 75 } });
    expect(record).toMatchObject({ mapItemId: null, frame: null });
  });
});

describe("stepBattle: moves", () => {
  it("logs start and end in image pixels", () => {
    const { entries } = run([map(), token("a")], [map(), token("a", { x: 150, y: 300 })]);
    expect(entries).toEqual([
      { t: "T1", type: "move", ref: "t1", from: { x: 200, y: 300 }, to: { x: 250, y: 400 } },
    ]);
  });
  it("ignores a nudge under half a pixel", () =>
    expect(run([map(), token("a")], [map(), token("a", { x: 1.2 })]).entries).toEqual([]));
  it("logs every token of a group drag", () => {
    const { entries } = run(
      [map(), token("a"), token("b", { x: 150 })],
      [map(), token("a", { y: 150 }), token("b", { x: 150, y: 150 })],
    );
    expect(entries.map((e) => (e.type === "move" ? e.ref : e.type))).toEqual(["t1", "t2"]);
  });
  it("logs nothing when map and tokens are moved and rescaled together", () => {
    const { entries } = run(
      [map(), token("a", { x: 150, y: 150 })],
      [
        map({ position: { x: 1000, y: 0 }, scale: { x: 2, y: 2 } }),
        token("a", { x: 1300, y: 300 }),
      ],
    );
    expect(entries).toEqual([]);
  });
  it("keeps the last frame when the map is deleted", () => {
    const { entries } = run([map(), token("a")], [token("a", { x: 150 })]);
    expect(entries).toEqual([
      { t: "T1", type: "move", ref: "t1", from: { x: 200, y: 300 }, to: { x: 250, y: 300 } },
    ]);
  });
});

describe("stepBattle: hp and initiative", () => {
  const hp = (...v: unknown[]) => {
    const [first, ...rest] = v.map((h) => [map(), token("a", { hp: h })]);
    return run(first, ...rest).entries;
  };
  const init = (...v: number[]) => {
    // A second rolled token keeps the battle from ending.
    const [first, ...rest] = v.map((n) => [map(), token("a", { init: n }), token("z", { init: 5 })]);
    return run(first, ...rest).entries;
  };

  it("logs previous and new hp", () =>
    expect(hp("12", "5")).toEqual([{ t: "T1", type: "hp", ref: "t1", from: 12, to: 5 }]));
  it("ignores a blank in between", () => expect(hp("5", "", "5")).toEqual([]));
  it("logs a first reading from null", () =>
    expect(hp(undefined, 7)).toEqual([{ t: "T1", type: "hp", ref: "t1", from: null, to: 7 }]));

  it("logs a roll landing", () =>
    expect(init(0, 9)).toEqual([{ t: "T1", type: "init", ref: "t1", from: null, to: 9 }]));
  it("does not log a clear", () => expect(init(9, 0)).toEqual([]));
  it("logs a re-roll", () =>
    expect(init(9, 0, 14)).toEqual([{ t: "T2", type: "init", ref: "t1", from: 9, to: 14 }]));
});

describe("stepBattle: tokens coming and going", () => {
  it("picks up a creature when it joins the list, not before", () => {
    const { entries } = run(
      [map(), token("a"), token("wasps", { list: false, hp: "22" })],
      [map(), token("a"), token("wasps", { list: false, hp: "20", x: 150 })],
      [map(), token("a"), token("wasps", { hp: "20", x: 150, init: 14 })],
      [map(), token("a"), token("wasps", { hp: "20", x: 300, init: 14 })],
    );
    expect(entries).toMatchObject([
      { t: "T2", type: "token", ref: "t2", itemId: "wasps", at: { x: 250 }, hp: 20, init: 14 },
      { t: "T3", type: "move", ref: "t2" },
    ]);
  });
  it("keeps tracking a token that left the list and the map", () => {
    const z = token("z", { init: 5 });
    const { entries } = run(
      [map(), z, token("a", { hp: "5" })],
      [map(), z, token("a", { hp: "0", list: false, x: 90000 })],
    );
    expect(types(entries)).toEqual(["move", "hp"]);
  });
  it("logs a deletion once, and the same ref on return", () => {
    const { entries } = run(
      [map(), token("a"), token("b")],
      [map(), token("a")],
      [map(), token("a")],
      [map(), token("a"), token("b")],
    );
    expect(entries).toMatchObject([
      { t: "T1", type: "gone", ref: "t2" },
      { t: "T3", type: "token", ref: "t2", itemId: "b" },
    ]);
  });
});

describe("stepBattle: end", () => {
  const ended = (e: BattleEntry[]) => types(e).includes("battle-end");

  it("does not end before any roll lands", () =>
    expect(run([map(), token("a", { init: 0 })], [map(), token("a", { init: 0 })]).entries).toEqual([]));
  it("ends when everyone is back to 0, and then stays silent", () => {
    const { entries, state } = run(
      [map(), token("a", { init: 0 })],
      [map(), token("a", { init: 9 })],
      [map(), token("a", { init: 0 })],
      [map(), token("a", { init: 0, x: 600 })],
    );
    expect(entries.at(-1)).toEqual({
      t: "T2",
      type: "battle-end",
      battle: "b1",
      reason: "initiative-cleared",
    });
    expect(state.ended).toBe(true);
  });
  it("ends when the list is emptied", () =>
    expect(
      ended(run([map(), token("a", { init: 9 })], [map(), token("a", { list: false })]).entries),
    ).toBe(true));
  it("stays open while anyone listed has a value", () =>
    expect(
      ended(
        run(
          [map(), token("a", { init: 9 }), token("b", { init: 4 })],
          [map(), token("a", { init: 0 }), token("b", { init: 4 })],
        ).entries,
      ),
    ).toBe(false));
  it("ignores an init left behind on an off-list token", () => {
    // Forge's "Clear list" deletes on-list and leaves init.
    const stale = token("stale", { init: 12, list: false });
    const s = start([map(), token("a", { init: 0 }), stale]);
    expect(s.state.armed).toBe(false);
    expect(types(s.entries)).toEqual(["battle-start", "token"]);
    expect(
      ended(run([map(), token("a", { init: 9 }), stale], [map(), token("a", { init: 0 }), stale]).entries),
    ).toBe(true);
  });
});

describe("pausing", () => {
  const elsewhere = [map({ id: "other" }), token("stranger")];
  it("pauses once when no tracked token is present, and resumes with the differences", () => {
    const { entries } = run(
      [map(), token("a", { init: 9 })],
      elsewhere,
      [],
      [map(), token("a", { init: 9, x: 150 })],
    );
    expect(entries).toMatchObject([
      { t: "T1", type: "pause" },
      { t: "T3", type: "resume" },
      { t: "T3", type: "move" },
    ]);
  });
  it("pauseBattle is a no-op when already paused", () => {
    const once = pauseBattle(start([map(), token("a")]).state, "T1");
    expect(types(once.entries)).toEqual(["pause"]);
    expect(pauseBattle(once.state, "T2").entries).toEqual([]);
  });
  it("isInScene looks for any tracked id", () => {
    const { state } = start([map(), token("a"), token("b")]);
    expect(isInScene(state, [token("b")])).toBe(true);
    expect(isInScene(state, elsewhere)).toBe(false);
  });
});

describe("restoreBattle", () => {
  const a = (o: Opts = {}) => token("a", { hp: "9", init: 9, ...o });
  it.each<[string, SceneItem[][]]>([
    ["just started", [[map(), a()]]],
    ["never rolled", [[map(), token("a")]]],
    [
      "moves, hp, init and newcomers",
      [[map(), a({ init: 0 })], [map(), a({ x: 300, hp: "4" }), token("n")]],
    ],
    ["a token gone", [[map(), a(), token("b")], [map(), a()]]],
    ["a token back", [[map(), a(), token("b")], [map(), a()], [map(), a(), token("b")]]],
    ["paused", [[map(), a()], []]],
    ["resumed", [[map(), a()], [], [map(), a()]]],
    ["ended", [[map(), a()], [map(), a({ init: 0 })]]],
    ["no map", [[a()], [a({ x: 5 })]]],
  ])("matches the live state: %s", (_name, [first, ...rest]) => {
    const { state, record, all } = run(first, ...rest);
    expect(restoreBattle(record, all)).toEqual(state);
  });

  it("survives entries that failed to save, without reusing a ref", () => {
    const { record, all } = run(
      [map(), a()],
      [map(), a(), token("lost")],
      [map(), a(), token("lost", { x: 300 }), token("kept")],
    );
    const saved = all.filter((e) => !(e.type === "token" && e.itemId === "lost"));
    const state = restoreBattle(record, saved);
    const { entries } = stepBattle(state, [map(), a(), token("lost"), token("kept")], "T9");
    expect(entries).toMatchObject([{ type: "token", itemId: "lost", ref: "t4" }]);
  });

  it("does not mutate the state it steps from", () => {
    const { state } = start([map(), a()]);
    const before = structuredClone(state);
    stepBattle(state, [map(), a({ x: 900, hp: "1" })], "T1");
    expect(state).toEqual(before);
  });
});
