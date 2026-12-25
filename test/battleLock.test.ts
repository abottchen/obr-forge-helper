import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdRecorderLock } from "../src/battleLock";

type Options = { steal?: boolean; signal?: AbortSignal };
interface Req {
  run: () => Promise<unknown>;
  reject: (e: Error) => void;
}

/** One exclusive lock with a queue, `steal` and `signal`, like the real API. */
class FakeLocks {
  private holder: Req | null = null;
  private queue: Req[] = [];
  request(_name: string, options: Options, cb: () => Promise<unknown>): Promise<unknown> {
    return new Promise((_resolve, reject) => {
      const req: Req = { run: cb, reject };
      if (options.steal) {
        const old = this.holder;
        this.grant(req);
        old?.reject(new DOMException("stolen", "AbortError"));
        return;
      }
      options.signal?.addEventListener("abort", () => {
        if (!this.queue.includes(req)) return;
        this.queue = this.queue.filter((r) => r !== req);
        reject(new DOMException("aborted", "AbortError"));
      });
      this.queue.push(req);
      this.next();
    });
  }
  /** The holding tab closes. */
  release(): void {
    this.holder = null;
    this.next();
  }
  private next(): void {
    if (!this.holder && this.queue.length) this.grant(this.queue.shift()!);
  }
  private grant(req: Req): void {
    this.holder = req;
    void Promise.resolve().then(() => req.run());
  }
}

const settle = () => new Promise((r) => setTimeout(r, 0));
function tab() {
  const gain = vi.fn();
  const lose = vi.fn();
  return { gain, lose, lock: holdRecorderLock(gain, lose) };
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
    locks.release();
    await settle();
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
    locks.release();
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
