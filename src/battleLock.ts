const LOCK_PREFIX = "forge-helper-battle-recorder/";

export interface RecorderLock {
  /** Make this tab the recorder. Resolves once onGain has run. */
  take(): Promise<void>;
}

/**
 * Two GM tabs in one room, in one browser, would each log the same battle, so
 * only one may record. Ask only as the GM: a holder that cannot record would
 * lock out the tab that can. The first tab holds a Web Lock for as long as it is open; the
 * others queue, and the next takes over when it closes. take() steals it:
 * the tab where the GM starts a battle is the one they are using.
 */
export function holdRecorderLock(
  roomId: string,
  onGain: () => void,
  onLose: () => void,
): RecorderLock {
  const locks = navigator.locks as LockManager | undefined;
  if (!locks) {
    onGain();
    return { take: async () => {} };
  }

  let held = false;
  let queued: AbortController | null = null;

  function request(options: LockOptions, onGranted?: () => void): Promise<void> {
    let granted = false;
    return locks!
      .request(LOCK_PREFIX + roomId, options, () => {
        granted = held = true;
        onGain();
        onGranted?.();
        return new Promise<void>(() => {}); // hold until the page goes away
      })
      .catch((e) => {
        if (!granted) throw e;
        // Stolen by another tab. Wait for it to close.
        held = false;
        onLose();
        queue();
      });
  }

  function queue(): void {
    const controller = new AbortController();
    queued = controller;
    request({ signal: controller.signal }).catch((e) => {
      // Aborted by our own take(); anything else means locks are unusable
      // here, and an unguarded recorder beats none.
      if (controller.signal.aborted) return;
      console.warn("[forge-helper] recorder lock unavailable", e);
      held = true;
      onGain();
    });
  }

  queue();
  return {
    take: () =>
      new Promise<void>((resolve, reject) => {
        if (held) return resolve();
        // A request left in the queue would come round again later.
        queued?.abort();
        request({ steal: true }, resolve).catch(reject);
      }),
  };
}
