import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OBR, __testHooks, notifications } from "./_mocks/obr-sdk";
import { mount } from "../src/main";
import * as exporter from "../src/battleExport";
import * as store from "../src/battleStore";
import type { BattleEntry } from "../src/battleTypes";
import {
  F_INIT,
  F_NAME,
  F_ON_LIST,
  INTERNAL_BATTLE_CHANGED_CHANNEL,
  INTERNAL_BATTLE_START_CHANNEL,
  INTERNAL_ROLL_CHANNEL,
} from "../src/constants";

vi.mock("../src/battleStore", { spy: true });
vi.mock("../src/battleExport", { spy: true });

const startOf = (id: string): BattleEntry => ({
  t: id,
  type: "battle-start",
  battle: id,
  map: null,
  grid: { type: "SQUARE", scale: "5ft", dpi: 150 },
});
const endOf = (id: string): BattleEntry => ({
  t: "z",
  type: "battle-end",
  battle: id,
  reason: "initiative-cleared",
});
const create = (id: string) =>
  store.createBattle({ id, room: "room-1", open: true, mapItemId: null, frame: null }, [startOf(id)]);
const settle = () => new Promise((r) => setTimeout(r, 30));

describe("battle log in the popover", () => {
  let root: HTMLElement;
  let unmount: (() => void) | undefined;

  beforeEach(async () => {
    __testHooks.reset();
    vi.mocked(store.listBattles).mockReset();
    vi.mocked(store.deleteBattles).mockReset();
    vi.mocked(exporter.downloadJson).mockReset().mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await store.__battleStoreTestHooks.reset();
    __testHooks.setRole("GM");
    __testHooks.setSelf("gm-1");
    __testHooks.setItems([
      {
        id: "goblin",
        name: "goblin",
        createdUserId: "gm-1",
        layer: "CHARACTER",
        metadata: { [F_ON_LIST]: true, [F_INIT]: 0, [F_NAME]: "goblin" },
      },
    ]);
    root = document.createElement("div");
    document.body.appendChild(root);
  });
  afterEach(() => {
    unmount?.();
    root.remove();
  });

  async function open() {
    unmount = await mount(root);
    await settle();
  }
  const click = async (selector: string) => {
    root.querySelector<HTMLElement>(selector)!.click();
    await settle();
  };
  const sent = () =>
    __testHooks.broadcasts
      .filter((b) => [INTERNAL_BATTLE_START_CHANNEL, INTERNAL_ROLL_CHANNEL].includes(b.channel))
      .map((b) => [b.channel, b.destination]);
  const ids = async () => (await store.listBattles()).map((b) => b.record.id);
  const exported = () =>
    (vi.mocked(exporter.downloadJson).mock.calls[0][0] as { battles: { id: string }[] }).battles.map(
      (b) => b.id,
    );

  it("announces a battle before the bulk roll", async () => {
    await open();
    await click("#fh-bulk");
    expect(sent()).toEqual([
      [INTERNAL_BATTLE_START_CHANNEL, "LOCAL"],
      [INTERNAL_ROLL_CHANNEL, "LOCAL"],
    ]);
  });
  it("does not for a single roll", async () => {
    await open();
    await click(".fh-roll");
    expect(sent()).toEqual([[INTERNAL_ROLL_CHANNEL, "LOCAL"]]);
  });
  it("rolls even if the announcement fails", async () => {
    await open();
    OBR.broadcast.sendMessage.mockRejectedValueOnce(new Error("nope"));
    await click("#fh-bulk");
    expect(sent()).toEqual([[INTERNAL_ROLL_CHANNEL, "LOCAL"]]);
  });

  it("downloads without deleting", async () => {
    await create("a");
    await store.appendEntries("a", [endOf("a")]);
    await open();
    await click("#fh-log-download");
    expect(exported()).toEqual(["a"]);
    expect(vi.mocked(exporter.downloadJson).mock.calls[0][1]).toMatch(
      /^forge-battles-\d{4}-\d\d-\d\d\.json$/,
    );
    expect(await ids()).toEqual(["a"]);
  });
  it("download & clear exports everything and keeps the open battle", async () => {
    await create("a");
    await create("b");
    await open();
    await click("#fh-log-clear");
    expect(exported()).toEqual(["a", "b"]);
    expect(await ids()).toEqual(["b"]);
    expect(root.querySelector(".fh-log-status")!.textContent).toContain("1 battle (recording)");
  });
  it("keeps a battle that ended after the download was taken", async () => {
    await create("a");
    await open();
    vi.mocked(exporter.downloadJson).mockImplementation(() => {
      void store.appendEntries("a", [endOf("a")]);
    });
    await click("#fh-log-clear");
    expect(await ids()).toEqual(["a"]);
  });
  it("does not clear when the download fails", async () => {
    await create("a");
    await store.appendEntries("a", [endOf("a")]);
    await open();
    vi.mocked(exporter.downloadJson).mockImplementation(() => {
      throw new Error("blocked");
    });
    await click("#fh-log-clear");
    expect(await ids()).toEqual(["a"]);
    expect(notifications).toEqual([
      { message: "Battle log download failed: blocked", level: "ERROR" },
    ]);
  });

  it("follows battles starting and ending", async () => {
    await open();
    const status = () => root.querySelector(".fh-log-status")!.textContent!.trim();
    expect(status()).toBe("Battle log: 0 battles");
    await create("a");
    await OBR.broadcast.sendMessage(INTERNAL_BATTLE_CHANGED_CHANNEL, {}, { destination: "LOCAL" });
    await settle();
    expect(status()).toBe("Battle log: 1 battle (recording)");
  });
});
