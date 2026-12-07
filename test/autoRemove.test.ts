import { describe, it, expect } from "vitest";
import "./_mocks/obr-sdk";
import { parseHp, findNewlyDead, type HpMap } from "../src/autoRemove";
import type { ForgeItem } from "../src/forge";
import { F_ON_LIST, F_NAME, F_HP, F_IN_PARTY } from "../src/constants";

function mob(
  id: string,
  hp: unknown,
  extra: Record<string, unknown> = {},
  owner = "gm-1",
): ForgeItem {
  return {
    id,
    name: id,
    createdUserId: owner,
    metadata: { [F_ON_LIST]: true, [F_HP]: hp, [F_NAME]: id, ...extra },
    text: { plainText: "" },
  };
}

const prev = (o: Record<string, number>): HpMap => new Map(Object.entries(o));

describe("parseHp", () => {
  it.each([
    ["12", 12],
    [7, 7],
    [" 0 ", 0],
    ["-3", -3],
  ])("%j -> %j", (raw, n) => expect(parseHp(raw)).toBe(n));

  it.each(["", "   ", "abc", undefined, null, NaN, Infinity, true])(
    "%j -> null",
    (raw) => expect(parseHp(raw)).toBeNull(),
  );
});

describe("findNewlyDead", () => {
  it("removes a GM-owned on-list token going 5 -> 0", () => {
    expect(findNewlyDead(prev({ g: 5 }), [mob("g", "0")], "gm-1").dead).toEqual([
      { id: "g", name: "g" },
    ]);
  });

  it("removes on 4 -> -3", () => {
    expect(findNewlyDead(prev({ g: 4 }), [mob("g", "-3")], "gm-1").dead).toHaveLength(1);
  });

  it("ignores a token with no previous HP (load or new item at 0)", () => {
    expect(findNewlyDead(prev({}), [mob("g", "0")], "gm-1").dead).toEqual([]);
  });

  it("ignores 0 -> 0 (added to battle at 0)", () => {
    expect(findNewlyDead(prev({ g: 0 }), [mob("g", "0")], "gm-1").dead).toEqual([]);
  });

  it("ignores blank HP, keeping the last known value instead", () => {
    const r = findNewlyDead(prev({ g: 5 }), [mob("g", "")], "gm-1");
    expect(r.dead).toEqual([]);
    expect(r.next.get("g")).toBe(5);
  });

  it("removes on 5 -> '' -> '0' (HP field cleared, then retyped)", () => {
    const mid = findNewlyDead(prev({ g: 5 }), [mob("g", "")], "gm-1").next;
    expect(findNewlyDead(mid, [mob("g", "0")], "gm-1").dead).toHaveLength(1);
  });

  it("removes on 4 -> '-' -> '-3' (typing a negative)", () => {
    const mid = findNewlyDead(prev({ g: 4 }), [mob("g", "-")], "gm-1").next;
    expect(findNewlyDead(mid, [mob("g", "-3")], "gm-1").dead).toHaveLength(1);
  });

  it("does not invent a value for a blank HP never seen as a number", () => {
    expect(findNewlyDead(prev({}), [mob("g", "")], "gm-1").next.has("g")).toBe(false);
  });

  it("ignores off-list tokens but still records their HP", () => {
    const r = findNewlyDead(
      prev({ g: 5 }),
      [mob("g", "0", { [F_ON_LIST]: undefined })],
      "gm-1",
    );
    expect(r.dead).toEqual([]);
    expect(r.next.get("g")).toBe(0);
  });

  it("ignores in-party tokens", () => {
    expect(
      findNewlyDead(prev({ g: 5 }), [mob("g", "0", { [F_IN_PARTY]: true })], "gm-1").dead,
    ).toEqual([]);
  });

  it("ignores player-owned tokens", () => {
    expect(findNewlyDead(prev({ v: 5 }), [mob("v", "0", {}, "p-1")], "gm-1").dead).toEqual(
      [],
    );
  });

  it("drops ids absent from the items list", () => {
    expect(findNewlyDead(prev({ gone: 5 }), [], "gm-1").next.has("gone")).toBe(false);
  });

  it("does not mutate the previous map", () => {
    const p = prev({ g: 5 });
    findNewlyDead(p, [mob("g", "0")], "gm-1");
    expect(p.get("g")).toBe(5);
  });

  it("uses combatantName for the name", () => {
    const item: ForgeItem = {
      ...mob("g", "0"),
      metadata: { [F_ON_LIST]: true, [F_HP]: "0" },
      text: { plainText: "Robust Goblin" },
    };
    expect(findNewlyDead(prev({ g: 5 }), [item], "gm-1").dead[0].name).toBe(
      "Robust Goblin",
    );
  });
});
