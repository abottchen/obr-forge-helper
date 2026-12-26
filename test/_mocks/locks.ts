/** Web Locks for tests: jsdom has none. */
type Options = { steal?: boolean; signal?: AbortSignal };
interface Req {
  run: () => Promise<unknown>;
  reject: (e: Error) => void;
}

/** Exclusive locks by name, each with a queue, `steal` and `signal`, like the real API. */
class OneLock {
  private holder: Req | null = null;
  private queue: Req[] = [];
  request(options: Options, cb: () => Promise<unknown>): Promise<unknown> {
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

export class FakeLocks {
  private locks = new Map<string, OneLock>();
  private named(name: string): OneLock {
    if (!this.locks.has(name)) this.locks.set(name, new OneLock());
    return this.locks.get(name)!;
  }
  request(name: string, options: Options, cb: () => Promise<unknown>): Promise<unknown> {
    return this.named(name).request(options, cb);
  }
  /** The tab holding `name` closes. */
  release(name: string): void {
    this.named(name).release();
  }
}
