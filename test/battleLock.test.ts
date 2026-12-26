import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdRecorderLock } from "../src/battleLock";
import { FakeLocks } from "./_mocks/locks";

const settle = () => new Promise((r) => setTimeout(r, 0));
function tab(room = "room-1") {
  const gain = vi.fn();
  const lose = vi.fn();
  return { gain, lose, lock: holdRecorderLock(room, gain, lose) };
}

describe("holdRecorderLock", () => {
  let locks: FakeLocks;
  beforeEach(() => {
    locks = new FakeLocks();
    Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
  });
  afterEach(() => {
    delete (navigator as unknown as Record<string, unknown>).locks;
  });

  it("gives the lock to the first tab, and to the next when it closes", async () => {
    const a = tab();
    const b = tab();
    await settle();
    expect(a.gain).toHaveBeenCalledTimes(1);
    expect(b.gain).not.toHaveBeenCalled();
    locks.release("forge-helper-battle-recorder/room-1");
    await settle();
    expect(b.gain).toHaveBeenCalledTimes(1);
  });

  it("does not contend across rooms", async () => {
    const a = tab("room-1");
    const b = tab("room-2");
    await settle();
    expect(a.gain).toHaveBeenCalledTimes(1);
    expect(b.gain).toHaveBeenCalledTimes(1);
  });

  it("take() steals; the loser is told, and regains it later", async () => {
    const a = tab();
    const b = tab();
    await settle();
    await b.lock.take();
    await settle();
    expect(b.gain).toHaveBeenCalledTimes(1);
    expect(a.lose).toHaveBeenCalledTimes(1);
    expect(b.lose).not.toHaveBeenCalled();
    locks.release("forge-helper-battle-recorder/room-1");
    await settle();
    expect(a.gain).toHaveBeenCalledTimes(2);
  });

  it("take() is a no-op for the holder", async () => {
    const a = tab();
    await settle();
    await a.lock.take();
    expect(a.gain).toHaveBeenCalledTimes(1);
    expect(a.lose).not.toHaveBeenCalled();
  });

  it("gains at once without Web Locks", async () => {
    delete (navigator as unknown as Record<string, unknown>).locks;
    const a = tab();
    expect(a.gain).toHaveBeenCalledTimes(1);
    await a.lock.take();
    expect(a.gain).toHaveBeenCalledTimes(1);
  });
});
