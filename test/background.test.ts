import { describe, it, expect, beforeEach, vi } from "vitest";
import { OBR, __testHooks, fakeDicex, notifications } from "./_mocks/obr-sdk";
import { handleRolls, startBackground, startAutoRemove, startReclaim } from "../src/background";
import { __dicePlusTestHooks } from "../src/dicePlus";
import {
  F_ON_LIST,
  F_INIT,
  F_NAME,
  F_DEX,
  F_HP,
  F_IN_PARTY,
  INTERNAL_ROLL_CHANNEL,
  INTERNAL_STATUS_CHANNEL,
  DICE_PLUS_ROLL_REQUEST_CHANNEL,
} from "../src/constants";

function token(id: string, owner: string, dex = "14") {
  return {
    id,
    name: id,
    createdUserId: owner,
    layer: "CHARACTER",
    metadata: { [F_ON_LIST]: true, [F_INIT]: 0, [F_NAME]: id, [F_DEX]: dex },
    text: { plainText: "" },
  };
}

describe("handleRolls", () => {
  beforeEach(() => {
    __testHooks.reset();
    __dicePlusTestHooks.reset();
    __testHooks.setRole("GM");
    __testHooks.setSelf("gm-1", "Adam");
  });

  it("writes the rolled initiative to Forge", async () => {
    __testHooks.setItems([token("goblin", "gm-1")]);
    fakeDicex({ mode: "reply", total: 14 });
    await handleRolls([{ itemId: "goblin", bonus: 2, mode: "normal" }]);
    expect(__testHooks.getItem("goblin")!.metadata[F_INIT]).toBe(14);
  });

  it("sends gm_only for a GM-controlled token", async () => {
    __testHooks.setItems([token("goblin", "gm-1")]);
    fakeDicex({ mode: "reply", total: 9 });
    await handleRolls([{ itemId: "goblin", bonus: 0, mode: "normal" }]);
    const req = __testHooks.broadcasts.find(
      (b) => b.channel === DICE_PLUS_ROLL_REQUEST_CHANNEL,
    )!;
    expect((req.data as Record<string, unknown>).rollTarget).toBe("gm_only");
  });

  it("sends everyone for a PC token, even when the GM rolls it", async () => {
    __testHooks.setItems([token("vex", "p-1")]);
    fakeDicex({ mode: "reply", total: 9 });
    await handleRolls([{ itemId: "vex", bonus: 0, mode: "normal" }]);
    const req = __testHooks.broadcasts.find(
      (b) => b.channel === DICE_PLUS_ROLL_REQUEST_CHANNEL,
    )!;
    expect((req.data as Record<string, unknown>).rollTarget).toBe("everyone");
  });

  it("builds notation from the requested mode and bonus", async () => {
    __testHooks.setItems([token("goblin", "gm-1")]);
    fakeDicex({ mode: "reply", total: 9 });
    await handleRolls([{ itemId: "goblin", bonus: 3, mode: "advantage" }]);
    const req = __testHooks.broadcasts.find(
      (b) => b.channel === DICE_PLUS_ROLL_REQUEST_CHANNEL,
    )!;
    expect((req.data as Record<string, unknown>).diceNotation).toBe("2d20kh1+3");
  });

  it("emits rolling then ok status for a successful roll", async () => {
    __testHooks.setItems([token("goblin", "gm-1")]);
    fakeDicex({ mode: "reply", total: 9 });
    await handleRolls([{ itemId: "goblin", bonus: 0, mode: "normal" }]);
    const states = __testHooks.broadcasts
      .filter((b) => b.channel === INTERNAL_STATUS_CHANNEL)
      .map((b) => (b.data as Record<string, unknown>).state);
    expect(states).toEqual(["rolling", "ok"]);
  });

  it("notifies on failure even with no status listener attached", async () => {
    __testHooks.setItems([token("goblin", "gm-1")]);
    fakeDicex({ mode: "error", message: "boom" });
    await handleRolls([{ itemId: "goblin", bonus: 0, mode: "normal" }]);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]!.message).toContain("boom");
    expect(notifications[0]!.level).toBe("ERROR");
  });

  it("continues the batch past a failing combatant", async () => {
    __testHooks.setItems([token("a", "gm-1"), token("b", "gm-1")]);
    let calls = 0;
    OBR.broadcast.onMessage(DICE_PLUS_ROLL_REQUEST_CHANNEL, (ev) => {
      const req = ev.data as { rollId: string; source: string; diceNotation: string };
      calls += 1;
      const channel = calls === 1 ? `${req.source}/roll-error` : `${req.source}/roll-result`;
      const payload =
        calls === 1
          ? { rollId: req.rollId, error: "first failed", notation: req.diceNotation }
          : {
              rollId: req.rollId,
              playerId: "gm-1",
              playerName: "Adam",
              rollTarget: "gm_only",
              result: {
                totalValue: 12,
                rollSummary: "12",
                groups: [],
              },
            };
      void OBR.broadcast.sendMessage(channel, payload, { destination: "LOCAL" });
    });
    await handleRolls([
      { itemId: "a", bonus: 0, mode: "normal" },
      { itemId: "b", bonus: 0, mode: "normal" },
    ]);
    expect(__testHooks.getItem("b")!.metadata[F_INIT]).toBe(12);
    expect(__testHooks.getItem("a")!.metadata[F_INIT]).toBe(0);
  });

  it("skips a combatant that has left the initiative list", async () => {
    __testHooks.setItems([]);
    fakeDicex({ mode: "reply", total: 9 });
    await handleRolls([{ itemId: "ghost", bonus: 0, mode: "normal" }]);
    const requests = __testHooks.broadcasts.filter(
      (b) => b.channel === DICE_PLUS_ROLL_REQUEST_CHANNEL,
    );
    expect(requests).toHaveLength(0);
    expect(notifications).toHaveLength(1);
  });

  it("notifies and clears the row's stuck status instead of dying silently when a shared dependency throws", async () => {
    __testHooks.setItems([token("goblin", "gm-1")]);
    // resolveSession() is called once, ahead of the per-spec loop; a throw
    // here previously aborted handleRolls as an unhandled rejection with no
    // notification and no status update, leaving the popover's optimistic
    // "rolling" row (set at click time, before the background is ever
    // invoked) disabled for the rest of the session.
    OBR.player.getRole.mockImplementationOnce(async () => {
      throw new Error("role fetch failed");
    });

    await expect(
      handleRolls([{ itemId: "goblin", bonus: 0, mode: "normal" }]),
    ).resolves.toBeUndefined();

    expect(notifications).toHaveLength(1);
    expect(notifications[0]!.message).toContain("role fetch failed");
    const states = __testHooks.broadcasts
      .filter((b) => b.channel === INTERNAL_STATUS_CHANNEL)
      .map((b) => (b.data as Record<string, unknown>).state);
    expect(states).toContain("error");
  });

  it("still notifies when invoked the way production does, through the roll-request broadcast listener", async () => {
    // The module's own `OBR.onReady(() => startBackground())` only fires
    // once, at import time — __testHooks.reset() (in beforeEach) wipes the
    // listener it registered along with everything else, so it must be
    // re-registered here to exercise the real
    // `void handleRolls(...).catch(...)` call site rather than calling
    // handleRolls() directly.
    startBackground();
    __testHooks.setItems([token("goblin", "gm-1")]);
    OBR.player.getRole.mockImplementationOnce(async () => {
      throw new Error("role fetch failed");
    });

    await OBR.broadcast.sendMessage(
      INTERNAL_ROLL_CHANNEL,
      { rolls: [{ itemId: "goblin", bonus: 0, mode: "normal" }] },
      { destination: "LOCAL" },
    );
    await new Promise((r) => setTimeout(r, 0));

    expect(notifications).toHaveLength(1);
  });

  it("logs to the console when the notification channel itself rejects", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      __testHooks.setItems([token("goblin", "gm-1")]);
      OBR.notification.show.mockRejectedValueOnce(new Error("notify channel down"));
      fakeDicex({ mode: "error", message: "boom" });

      await handleRolls([{ itemId: "goblin", bonus: 0, mode: "normal" }]);
      await new Promise((r) => setTimeout(r, 0));

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("[forge-helper]"),
        expect.any(Error),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe("auto-remove", () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));

  function mob(id: string, hp: string, extra: Record<string, unknown> = {}) {
    return {
      id,
      name: id,
      createdUserId: "gm-1",
      layer: "CHARACTER",
      metadata: { [F_ON_LIST]: true, [F_INIT]: 12, [F_NAME]: id, [F_HP]: hp, ...extra },
      text: { plainText: "" },
    };
  }

  async function start(seed: ReturnType<typeof mob>[]) {
    __testHooks.setItems(seed);
    startAutoRemove();
    await flush();
  }

  beforeEach(() => {
    __testHooks.reset();
    __testHooks.setRole("GM");
    __testHooks.setSelf("gm-1", "Adam");
    OBR.scene.items.updateItems.mockClear();
  });

  it("removes and notifies when a monster drops to 0", async () => {
    await start([mob("g", "5")]);
    __testHooks.setItems([mob("g", "0")]);
    await flush();
    const md = __testHooks.getItem("g")!.metadata;
    expect(F_ON_LIST in md).toBe(false);
    expect(F_INIT in md).toBe(false);
    expect(notifications).toEqual([
      { message: "Removed from battle (0 HP): g", level: "INFO" },
    ]);
  });

  it("sends one notification for two tokens dying in the same change", async () => {
    await start([mob("a", "5"), mob("b", "7")]);
    __testHooks.setItems([mob("a", "0"), mob("b", "0")]);
    await flush();
    expect(OBR.scene.items.updateItems).toHaveBeenCalledTimes(1);
    expect(notifications).toEqual([
      { message: "Removed from battle (0 HP): a, b", level: "INFO" },
    ]);
  });

  it("does not re-trigger on its own write", async () => {
    await start([mob("g", "5")]);
    __testHooks.setItems([mob("g", "0")]);
    await flush();
    await flush();
    await flush();
    expect(OBR.scene.items.updateItems).toHaveBeenCalledTimes(1);
    expect(notifications).toHaveLength(1);
  });

  it("removes when HP is cleared and then retyped as 0", async () => {
    await start([mob("g", "5")]);
    __testHooks.setItems([mob("g", "")]);
    __testHooks.setItems([mob("g", "0")]);
    await flush();
    expect(F_ON_LIST in __testHooks.getItem("g")!.metadata).toBe(false);
    expect(notifications).toEqual([
      { message: "Removed from battle (0 HP): g", level: "INFO" },
    ]);
  });

  it("does nothing for a token already at 0 at startup", async () => {
    await start([mob("g", "0")]);
    __testHooks.setItems([mob("g", "0")]);
    await flush();
    expect(OBR.scene.items.updateItems).not.toHaveBeenCalled();
    expect(notifications).toEqual([]);
  });

  it("ignores an in-party GM-owned ally", async () => {
    await start([mob("sg", "5", { [F_IN_PARTY]: true })]);
    __testHooks.setItems([mob("sg", "0", { [F_IN_PARTY]: true })]);
    await flush();
    expect(__testHooks.getItem("sg")!.metadata[F_ON_LIST]).toBe(true);
    expect(notifications).toEqual([]);
  });

  it("does nothing on a player client", async () => {
    __testHooks.setRole("PLAYER");
    await start([mob("g", "5")]);
    __testHooks.setItems([mob("g", "0")]);
    await flush();
    expect(__testHooks.getItem("g")!.metadata[F_ON_LIST]).toBe(true);
    expect(notifications).toEqual([]);
  });

  it("does not let a stale startup seed overwrite a newer change", async () => {
    let release!: (items: unknown[]) => void;
    OBR.scene.items.getItems.mockImplementationOnce(
      () => new Promise((r) => (release = r)) as never,
    );
    startAutoRemove();
    __testHooks.setItems([mob("g", "0")]);
    release([mob("g", "5")]);
    await flush();
    __testHooks.setItems([mob("g", "0")]);
    await flush();
    expect(OBR.scene.items.updateItems).not.toHaveBeenCalled();
    expect(notifications).toEqual([]);
  });

  it("notifies an error when the write fails", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    await start([mob("g", "5")]);
    OBR.scene.items.updateItems.mockRejectedValueOnce(new Error("boom"));
    __testHooks.setItems([mob("g", "0")]);
    await flush();
    expect(notifications).toEqual([
      { message: "Auto-remove failed — g: boom", level: "ERROR" },
    ]);
    warnSpy.mockRestore();
  });
});

describe("reclaim", () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const urida = () => ({
    id: "u",
    name: "u",
    createdUserId: "old-id",
    layer: "CHARACTER",
    metadata: { [F_NAME]: "Urida" },
  });
  const scorpio = (id: string) => ({ id, name: "ScorpioTHK", role: "PLAYER" as const });

  beforeEach(() => {
    __testHooks.reset();
    __testHooks.setRole("GM");
    __testHooks.setSelf("gm-1", "Adam");
    OBR.scene.items.updateItems.mockClear();
    OBR.scene.items.getItems.mockClear();
    __testHooks.setItems([urida()]);
  });

  it("gives Urida back when he joins", async () => {
    startReclaim();
    __testHooks.setParty([scorpio("new-id")]);
    await flush();
    expect(__testHooks.getItem("u")!.createdUserId).toBe("new-id");
    expect(notifications).toEqual([
      { message: "Gave Urida back to ScorpioTHK.", level: "INFO" },
    ]);
  });

  it("does nothing on a player client", async () => {
    __testHooks.setRole("PLAYER");
    startReclaim();
    __testHooks.setParty([scorpio("new-id")]);
    await flush();
    expect(__testHooks.getItem("u")!.createdUserId).toBe("old-id");
    expect(OBR.scene.items.updateItems).not.toHaveBeenCalled();
    expect(notifications).toEqual([]);
  });

  it("does not notify again once he has it", async () => {
    startReclaim();
    __testHooks.setParty([scorpio("new-id")]);
    await flush();
    __testHooks.setParty([scorpio("new-id")]);
    await flush();
    expect(notifications).toHaveLength(1);
  });

  it("waits out a refresh where both connections carry his name", async () => {
    startReclaim();
    __testHooks.setParty([scorpio("old-id"), scorpio("new-id")]);
    await flush();
    expect(__testHooks.getItem("u")!.createdUserId).toBe("old-id");
    __testHooks.setParty([scorpio("new-id")]);
    await flush();
    expect(__testHooks.getItem("u")!.createdUserId).toBe("new-id");
  });

  it("runs when the scene becomes ready", async () => {
    __testHooks.setSceneReady(false);
    startReclaim();
    __testHooks.setParty([scorpio("new-id")]);
    await flush();
    expect(__testHooks.getItem("u")!.createdUserId).toBe("old-id");
    expect(OBR.scene.items.getItems).not.toHaveBeenCalled();
    __testHooks.setSceneReady(true);
    await flush();
    expect(__testHooks.getItem("u")!.createdUserId).toBe("new-id");
  });

  it("reports a failed write", async () => {
    OBR.scene.items.updateItems.mockRejectedValueOnce(new Error("nope"));
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      startReclaim();
      await flush(); // let the startup run finish, so only the join run writes
      __testHooks.setParty([scorpio("new-id")]);
      await flush();
      expect(notifications).toEqual([
        { message: "Couldn't give Urida back to ScorpioTHK: nope", level: "ERROR" },
      ]);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
