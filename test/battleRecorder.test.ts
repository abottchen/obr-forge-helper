import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OBR, __testHooks, fakeDicex, notifications, type MockItem } from "./_mocks/obr-sdk";
import { FakeLocks } from "./_mocks/locks";
import { handleRolls, startBackground } from "../src/background";
import { startBattleLog } from "../src/battleRecorder";
import * as store from "../src/battleStore";
import {
  F_HP,
  F_INIT,
  F_NAME,
  F_ON_LIST,
  INTERNAL_BATTLE_CHANGED_CHANNEL,
  INTERNAL_BATTLE_START_CHANNEL,
} from "../src/constants";

vi.mock("../src/battleStore", { spy: true });

function map(id = "m1", name = "Shrine"): MockItem {
  return {
    id,
    name,
    createdUserId: "gm-1",
    layer: "MAP",
    type: "IMAGE",
    zIndex: 1,
    position: { x: 0, y: 0 },
    rotation: 0,
    scale: { x: 1, y: 1 },
    metadata: {},
    image: { width: 878, height: 1099, url: "u" },
    grid: { dpi: 50, offset: { x: 200, y: 300 } },
  };
}
function token(id: string, init = 0, x = 0): MockItem {
  return {
    ...map(id, id),
    layer: "CHARACTER",
    position: { x, y: 0 },
    metadata: { [F_ON_LIST]: true, [F_INIT]: init, [F_NAME]: id, [F_HP]: "10" },
  };
}

const settle = () => new Promise((r) => setTimeout(r, 30));
const click = async () => {
  await OBR.broadcast.sendMessage(INTERNAL_BATTLE_START_CHANNEL, {}, { destination: "LOCAL" });
  await settle();
};
const setInits = async (value: number, ...ids: string[]) => {
  await OBR.scene.items.updateItems(ids, (ds) => ds.forEach((d) => (d.metadata[F_INIT] = value)));
  await settle();
};
const logged = async () => (await store.listBattles()).map((b) => b.entries.map((e) => e.type));
const messages = () => notifications.map((n) => n.message);

/** A page load: fresh listeners, same database. */
async function load(items: MockItem[], wait = true) {
  __testHooks.reset();
  __testHooks.setRole("GM");
  __testHooks.setSelf("gm-1", "Adam");
  __testHooks.setItems(items);
  startBattleLog();
  if (wait) await settle();
}

describe("startBattleLog", () => {
  beforeEach(async () => {
    vi.mocked(store.appendEntries).mockReset();
    vi.mocked(store.createBattle).mockReset();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await store.__battleStoreTestHooks.reset();
  });

  it("records a battle and tells the GM", async () => {
    await load([map(), token("goblin")]);
    await click();
    expect(await logged()).toEqual([["battle-start", "token"]]);
    expect(notifications).toEqual([{ message: "Battle log started: Shrine", level: "INFO" }]);
    expect(__testHooks.broadcasts).toContainEqual({
      channel: INTERNAL_BATTLE_CHANGED_CHANNEL,
      data: {},
      destination: "LOCAL",
    });
  });

  it("is running in the background page", async () => {
    await load([]);
    __testHooks.reset();
    __testHooks.setRole("GM");
    __testHooks.setItems([map(), token("goblin")]);
    startBackground();
    await click();
    expect(await logged()).toEqual([["battle-start", "token"]]);
  });

  it("says so when there is no map", async () => {
    await load([token("goblin")]);
    await click();
    expect(messages()).toEqual(["Battle log started (no map found)"]);
  });

  it("does nothing for a player", async () => {
    await load([map(), token("goblin")]);
    __testHooks.setRole("PLAYER");
    await click();
    expect(await logged()).toEqual([]);
    expect(messages()).toEqual([]);
  });

  it("stores moves", async () => {
    await load([map(), token("goblin")]);
    await click();
    __testHooks.setItems([map(), token("goblin", 0, 150)]);
    await settle();
    expect((await store.listBattles())[0].entries.at(-1)).toMatchObject({
      type: "move",
      ref: "t1",
      from: { x: 200, y: 300 },
      to: { x: 250, y: 300 },
    });
  });

  it("ends when initiative is cleared, once", async () => {
    await load([map(), token("goblin")]);
    await click();
    await setInits(9, "goblin");
    await setInits(0, "goblin");
    await setInits(0, "goblin");
    expect(await logged()).toEqual([["battle-start", "token", "init", "battle-end"]]);
    expect(messages()).toEqual(["Battle log started: Shrine", "Battle log ended: Shrine"]);
    expect(await store.getOpenBattle("room-1")).toBeNull();
  });

  it("continues the battle on a reinforcement click", async () => {
    await load([map(), token("goblin", 9)]);
    await click();
    __testHooks.setItems([map(), token("goblin", 9), token("late")]);
    await click();
    expect(await logged()).toEqual([["battle-start", "token", "token"]]);
    expect(messages()).toEqual(["Battle log started: Shrine"]);
  });

  it("resumes after a refresh, logging what changed meanwhile, silently", async () => {
    await load([map(), token("goblin", 9)]);
    await click();
    await load([map(), token("goblin", 9, 150)]);
    expect(await logged()).toEqual([["battle-start", "token", "move"]]);
    expect(messages()).toEqual([]);
  });

  it("notices after a refresh that the battle ended", async () => {
    await load([map(), token("goblin", 9)]);
    await click();
    await load([map(), token("goblin", 0)]);
    expect((await logged())[0].at(-1)).toBe("battle-end");
    expect(messages()).toEqual(["Battle log ended: Shrine"]);
  });

  it("pauses while the scene is closed and resumes on return", async () => {
    await load([map(), token("goblin", 9)]);
    await click();
    __testHooks.setSceneReady(false);
    __testHooks.setItems([]);
    await settle();
    __testHooks.setItems([map(), token("goblin", 9)]);
    __testHooks.setSceneReady(true);
    await settle();
    expect(await logged()).toEqual([["battle-start", "token", "pause", "resume"]]);
    expect(messages().slice(1)).toEqual([
      "Battle log paused: Shrine",
      "Battle log resumed: Shrine",
    ]);
  });

  it("closes the old battle when one starts in another scene", async () => {
    await load([map(), token("goblin", 9)]);
    await click();
    __testHooks.setItems([map("m2", "Cave"), token("orc")]);
    await click();
    const [old, fresh] = await store.listBattles();
    expect(old.entries.at(-1)).toMatchObject({ type: "battle-end", reason: "superseded" });
    expect(fresh.record.open).toBe(true);
    expect(messages()).toEqual([
      "Battle log started: Shrine",
      "Battle log paused: Shrine",
      "Battle log started: Cave",
    ]);
  });

  it("continues a saved battle when clicked before it is restored", async () => {
    await load([map(), token("goblin", 9)]);
    await click();
    await load([map(), token("goblin", 9)], false);
    await click();
    expect(await logged()).toEqual([["battle-start", "token"]]);
  });

  it("starts one battle on a double click", async () => {
    await load([map(), token("goblin")]);
    void click();
    await click();
    expect(await logged()).toHaveLength(1);
  });

  it("abandons a start if the scene changes under it", async () => {
    await load([map(), token("goblin")]);
    let release!: (n: number) => void;
    OBR.scene.grid.getDpi.mockImplementationOnce(() => new Promise((r) => (release = r)));
    await click();
    __testHooks.setSceneReady(false);
    __testHooks.setSceneReady(true);
    release(150);
    await settle();
    expect(await logged()).toEqual([]);
  });

  it("uses changes that arrive while a start is waiting", async () => {
    await load([map(), token("goblin")]);
    let release!: (i: MockItem[]) => void;
    OBR.scene.items.getItems.mockImplementationOnce(() => new Promise((r) => (release = r)));
    await click();
    __testHooks.setItems([map(), token("goblin", 0, 150)]);
    release([map(), token("goblin")]);
    await settle();
    expect((await store.listBattles())[0].entries[1]).toMatchObject({ at: { x: 250, y: 300 } });
  });

  it("reports a failing save once, and rolls still work", async () => {
    await load([map(), token("goblin"), token("orc", 5)]);
    await click();
    vi.mocked(store.appendEntries).mockRejectedValue(new Error("disk full"));
    fakeDicex({ mode: "reply", total: 14 });
    await handleRolls([{ itemId: "goblin", bonus: 0, mode: "normal" }]);
    await setInits(3, "orc");
    expect(__testHooks.getItem("goblin")!.metadata[F_INIT]).toBe(14);
    expect(notifications.filter((n) => n.level === "ERROR")).toEqual([
      { message: "Battle log isn't saving: disk full", level: "ERROR" },
    ]);
  });

  it("records nothing when the battle cannot be created", async () => {
    await load([map(), token("goblin")]);
    vi.mocked(store.createBattle).mockRejectedValueOnce(new Error("blocked"));
    await click();
    __testHooks.setItems([map(), token("goblin", 0, 150)]);
    await settle();
    expect(messages()).toEqual(["Battle log isn't saving: blocked"]);
    // The next click gets a fresh try.
    await click();
    expect(await logged()).toEqual([["battle-start", "token"]]);
  });

  describe("with another OBR tab open in the browser", () => {
    beforeEach(() =>
      Object.defineProperty(navigator, "locks", { value: new FakeLocks(), configurable: true }),
    );
    afterEach(() => {
      delete (navigator as unknown as Record<string, unknown>).locks;
    });

    it.each([
      ["a player", () => __testHooks.setRole("PLAYER")],
      ["the GM of another room", () => __testHooks.setRoom("room-2")],
    ])("keeps recording after a refresh when the other tab is %s", async (_who, become) => {
      await load([map(), token("goblin", 9)]);
      await click();
      const saved = await store.listBattles();
      expect(saved).toHaveLength(1);

      // The GM's page goes away; the other tab is then first in line.
      Object.defineProperty(navigator, "locks", { value: new FakeLocks(), configurable: true });
      __testHooks.reset();
      __testHooks.setRole("GM");
      become();
      __testHooks.setItems([map("m9", "Elsewhere"), token("stranger")]);
      startBattleLog();
      await settle();

      await load([map(), token("goblin", 9)]);
      __testHooks.setItems([map(), token("goblin", 9, 150)]);
      await settle();
      await setInits(0, "goblin");
      expect(await logged()).toEqual([["battle-start", "token", "move", "battle-end"]]);
    });
  });
});
