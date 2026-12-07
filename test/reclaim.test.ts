import { describe, it, expect } from "vitest";
import "./_mocks/obr-sdk";
import { planReclaim } from "../src/reclaim";
import type { ForgeItem } from "../src/forge";
import { F_NAME } from "../src/constants";

function tok(id: string, unit: string, owner: string): ForgeItem {
  return { id, name: id, createdUserId: owner, metadata: { [F_NAME]: unit } };
}

const P = { player: "ScorpioTHK", unit: "Urida" };
const him = [{ id: "new-id", name: "ScorpioTHK" }];

describe("planReclaim", () => {
  it("reassigns an offline-owned Urida to his live id", () => {
    expect(planReclaim([tok("u", "Urida", "old-id")], him, "gm-1", P)).toEqual({
      playerId: "new-id",
      itemIds: ["u"],
    });
  });

  it("matches names trimmed and case-insensitively", () => {
    expect(
      planReclaim(
        [tok("u", "URIDA ", "old-id")],
        [{ id: "new-id", name: " scorpiothk " }],
        "gm-1",
        P,
      ),
    ).toEqual({ playerId: "new-id", itemIds: ["u"] });
  });

  it("falls back to the item name when Forge has no unit name", () => {
    const item: ForgeItem = { id: "u", name: "Urida", createdUserId: "old-id", metadata: {} };
    expect(planReclaim([item], him, "gm-1", P)).toEqual({ playerId: "new-id", itemIds: ["u"] });
  });

  it("returns null when he is not connected", () => {
    expect(
      planReclaim([tok("u", "Urida", "old-id")], [{ id: "p2", name: "Other" }], "gm-1", P),
    ).toBeNull();
  });

  it("returns null when two connected players carry his name", () => {
    expect(
      planReclaim(
        [tok("u", "Urida", "older-id")],
        [
          { id: "old-id", name: "ScorpioTHK" },
          { id: "new-id", name: "ScorpioTHK" },
        ],
        "gm-1",
        P,
      ),
    ).toBeNull();
  });

  it("treats two connections with the same id as one player", () => {
    expect(
      planReclaim([tok("u", "Urida", "old-id")], [...him, ...him], "gm-1", P),
    ).toEqual({ playerId: "new-id", itemIds: ["u"] });
  });

  it("returns null when Urida is already his", () => {
    expect(planReclaim([tok("u", "Urida", "new-id")], him, "gm-1", P)).toBeNull();
  });

  it("leaves Urida with a connected owner", () => {
    const players = [...him, { id: "p2", name: "Other" }];
    expect(planReclaim([tok("u", "Urida", "p2")], players, "gm-1", P)).toBeNull();
    expect(planReclaim([tok("u", "Urida", "gm-1")], players, "gm-1", P)).toBeNull();
  });

  it("ignores tokens with other names", () => {
    expect(
      planReclaim([tok("x", "Goblin", "old-id"), tok("u", "Urida", "old-id")], him, "gm-1", P),
    ).toEqual({ playerId: "new-id", itemIds: ["u"] });
  });

  it("reassigns every offline Urida", () => {
    expect(
      planReclaim([tok("a", "Urida", "old-id"), tok("b", "Urida", "older-id")], him, "gm-1", P),
    ).toEqual({ playerId: "new-id", itemIds: ["a", "b"] });
  });
});
