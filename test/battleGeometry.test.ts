import { describe, it, expect } from "vitest";
import {
  describeMap,
  frameOf,
  isOnMap,
  pickBattleMap,
  toMapPoint,
  tokenCells,
} from "../src/battleGeometry";
import type { SceneItem } from "../src/battleTypes";
import { F_INIT, F_ON_LIST } from "../src/constants";

function map(over: Partial<SceneItem> = {}): SceneItem {
  return {
    id: "m1",
    name: "Shrine",
    createdUserId: "gm-1",
    type: "IMAGE",
    layer: "MAP",
    zIndex: 1,
    position: { x: 5100, y: 2700 },
    rotation: 0,
    scale: { x: 1, y: 1 },
    metadata: {},
    image: { width: 878, height: 1099, url: "https://x/map.webp" },
    grid: { dpi: 50, offset: { x: 200, y: 300 } },
    ...over,
  };
}

function token(id: string, x: number, y: number, over: Partial<SceneItem> = {}): SceneItem {
  return {
    ...map(),
    id,
    name: id,
    layer: "CHARACTER",
    position: { x, y },
    image: { width: 560, height: 560, url: "https://x/t.webp" },
    grid: { dpi: 280, offset: { x: 280, y: 280 } },
    ...over,
  };
}
const listed = (id: string, x: number, y: number, init = 0) =>
  token(id, x, y, { metadata: { [F_ON_LIST]: true, [F_INIT]: init } });

const f = (o: Partial<SceneItem> = {}) => frameOf(map(o), 150)!;

describe("toMapPoint", () => {
  it("puts the map's own position at its grid offset", () =>
    expect(toMapPoint({ x: 5100, y: 2700 }, f())).toEqual({ x: 200, y: 300 }));
  it("one scene square is one image square", () =>
    expect(toMapPoint({ x: 5250, y: 2700 }, f())).toEqual({ x: 250, y: 300 }));
  it("undoes a per-axis stretch", () =>
    expect(toMapPoint({ x: 5400, y: 2850 }, f({ scale: { x: 2, y: 1 } }))).toEqual({ x: 250, y: 350 }));
  it("undoes a clockwise quarter turn", () =>
    expect(toMapPoint({ x: 5100, y: 2850 }, f({ rotation: 90 }))).toEqual({ x: 250, y: 300 }));
  it("undoes a horizontal flip", () =>
    expect(toMapPoint({ x: 5250, y: 2700 }, f({ scale: { x: -1, y: 1 } }))).toEqual({ x: 150, y: 300 }));
  it("passes scene coordinates through, rounded, without a map", () =>
    expect(toMapPoint({ x: 1.005001, y: 2 }, null)).toEqual({ x: 1.01, y: 2 }));
  it("never returns -0", () =>
    expect(Object.is(toMapPoint({ x: -0.001, y: 0 }, null).x, 0)).toBe(true));
});

describe("frameOf and isOnMap", () => {
  it("has no frame without an image", () =>
    expect(frameOf(map({ image: undefined }), 150)).toBeNull());
  it("knows inside from outside", () => {
    expect(isOnMap({ x: 5100, y: 2700 }, f())).toBe(true);
    // The left edge is 200 image px = 600 scene units left of the position.
    expect(isOnMap({ x: 4500, y: 2700 }, f())).toBe(true);
    expect(isOnMap({ x: 4490, y: 2700 }, f())).toBe(false);
  });
});

describe("describeMap", () => {
  it("reports image size, scene size and cell size", () =>
    expect(describeMap(map({ scale: { x: 2, y: 1 } }), f({ scale: { x: 2, y: 1 } }))).toEqual({
      name: "Shrine",
      url: "https://x/map.webp",
      width: 878,
      height: 1099,
      sceneWidth: 5268,
      sceneHeight: 3297,
      cell: { x: 25, y: 50 },
      gridOffset: { x: 200, y: 300 },
    }));
});

describe("pickBattleMap", () => {
  const A = map({ id: "A" });
  const B = map({ id: "B", position: { x: 50000, y: 2700 } });

  it("takes the map under the most listed tokens, ignoring unlisted ones", () => {
    const items = [
      A,
      B,
      listed("a1", 5100, 2700),
      listed("a2", 5250, 2700, 12),
      listed("a3", 5400, 2700),
      listed("b1", 50000, 2700),
      ...[1, 2, 3, 4, 5].map((n) => token(`c${n}`, 50000, 2700)),
    ];
    expect(pickBattleMap(items, 150)?.id).toBe("A");
  });
  it("counts an overlapped token only for the top map", () => {
    const under = map({ id: "under", zIndex: 1 });
    const over = map({ id: "over", zIndex: 5 });
    expect(pickBattleMap([over, under, listed("t", 5100, 2700)], 150)?.id).toBe("over");
  });
  it("breaks a tie by CHARACTER count, then by zIndex", () => {
    const tied = [A, B, listed("a", 5100, 2700), listed("b", 50000, 2700)];
    expect(pickBattleMap([...tied, token("c", 5100, 2700)], 150)?.id).toBe("A");
    expect(pickBattleMap([...tied, token("c", 50000, 2700)], 150)?.id).toBe("B");
    const low = map({ id: "low", zIndex: 1 });
    const high = map({ id: "high", zIndex: 9, position: { x: 50000, y: 2700 } });
    expect(
      pickBattleMap([low, high, listed("a", 5100, 2700), listed("b", 50000, 2700)], 150)?.id,
    ).toBe("high");
  });
  it("is null with no map under any listed token", () => {
    expect(pickBattleMap([A, listed("t", 0, 90000), token("c", 5100, 2700)], 150)).toBeNull();
    expect(pickBattleMap([listed("t", 0, 0)], 150)).toBeNull();
  });
  it("ignores a MAP item with no image", () =>
    expect(pickBattleMap([map({ image: undefined }), listed("t", 5100, 2700)], 150)).toBeNull());
});

describe("tokenCells", () => {
  it("measures a token in grid squares", () =>
    expect(tokenCells(token("t", 0, 0))).toEqual({ x: 2, y: 2 }));
  it("is null without an image", () =>
    expect(tokenCells(token("t", 0, 0, { image: undefined }))).toBeNull());
});
