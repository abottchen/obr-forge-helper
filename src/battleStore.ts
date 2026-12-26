import type { BattleEntry, BattleRecord } from "./battleTypes";

/**
 * Battles live in IndexedDB, shared by the background page (which writes) and
 * the popover (which reads and clears): same origin, same database. It is
 * local to this browser. Every function is one transaction, resolved when it
 * commits, so a battle is never left without its entries.
 */
const DB_NAME = "forge-helper-battles";
const BATTLES = "battles";
const ENTRIES = "entries";
const BY_BATTLE = "battle";

/** Every room in this browser shares the database; each records its own battle. */
export interface StoredRecord extends BattleRecord {
  room: string;
}

export interface StoredBattle {
  record: StoredRecord;
  entries: BattleEntry[];
}

interface EntryRow {
  battle: string;
  entry: BattleEntry;
}

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(BATTLES, { keyPath: "id" });
      req.result.createObjectStore(ENTRIES, { autoIncrement: true }).createIndex(BY_BATTLE, "battle");
    };
    req.onsuccess = () => {
      const db = req.result;
      // Reopen on the next call if the browser drops the connection.
      db.onclose = () => (opening = null);
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  }).catch((e) => {
    opening = null; // let the next call try again
    throw e;
  });
  return opening;
}

/** Run `body` in one transaction; resolves with its value once committed. */
async function transact<T>(
  mode: IDBTransactionMode,
  body: (battles: IDBObjectStore, entries: IDBObjectStore) => Promise<T>,
): Promise<T> {
  const db = await open();
  const tx = db.transaction([BATTLES, ENTRIES], mode);
  const committed = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted"));
  });
  // `body` may fail first; don't let the abort surface as unhandled.
  committed.catch(() => {});
  let value: T;
  try {
    value = await body(tx.objectStore(BATTLES), tx.objectStore(ENTRIES));
  } catch (e) {
    try {
      tx.abort();
    } catch {
      /* already aborted */
    }
    throw e;
  }
  await committed;
  return value;
}

function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function allRecords(battles: IDBObjectStore): Promise<StoredRecord[]> {
  return result(battles.getAll() as IDBRequest<StoredRecord[]>);
}

async function withEntries(record: StoredRecord, entries: IDBObjectStore): Promise<StoredBattle> {
  const rows = await result(
    entries.index(BY_BATTLE).getAll(record.id) as IDBRequest<EntryRow[]>,
  );
  return { record, entries: rows.map((r) => r.entry) };
}

/**
 * Only one battle per room is ever open. Any other still marked open lost its ending to
 * a failed save, and is closed here or it could never be cleared.
 */
export function createBattle(record: StoredRecord, log: BattleEntry[]): Promise<void> {
  return transact("readwrite", async (battles, entries) => {
    for (const r of await allRecords(battles)) {
      if (r.open && r.room === record.room) battles.put({ ...r, open: false });
    }
    battles.add(record);
    for (const entry of log) entries.add({ battle: record.id, entry } satisfies EntryRow);
  });
}

/** Appending a `battle-end` also closes the battle. */
export function appendEntries(id: string, log: BattleEntry[]): Promise<void> {
  return transact("readwrite", async (battles, entries) => {
    const record = (await result(battles.get(id))) as StoredRecord | undefined;
    if (!record) throw new Error(`no stored battle ${id}`);
    for (const entry of log) entries.add({ battle: id, entry } satisfies EntryRow);
    if (log.some((e) => e.type === "battle-end")) battles.put({ ...record, open: false });
  });
}

/** The battle still being recorded in this room. */
export function getOpenBattle(room: string): Promise<StoredBattle | null> {
  return transact("readonly", async (battles, entries) => {
    const record = (await allRecords(battles)).filter((r) => r.open && r.room === room).pop();
    return record ? withEntries(record, entries) : null;
  });
}

/** Oldest first, by start entry: ids only resolve to the second. */
export function listBattles(): Promise<StoredBattle[]> {
  return transact("readonly", async (battles, entries) => {
    const records = await allRecords(battles);
    const stored = await Promise.all(records.map((r) => withEntries(r, entries)));
    const start = (b: StoredBattle) => b.entries[0]?.t ?? "";
    return stored.sort((a, b) => (start(a) < start(b) ? -1 : start(a) > start(b) ? 1 : 0));
  });
}

/** Counts every battle in the browser; `recording` is about this room. */
export function battleSummary(room: string): Promise<{ count: number; recording: boolean }> {
  return transact("readonly", async (battles) => {
    const records = await allRecords(battles);
    return { count: records.length, recording: records.some((r) => r.open && r.room === room) };
  });
}

/** Battles still open are skipped. */
export function deleteBattles(ids: string[]): Promise<void> {
  return transact("readwrite", async (battles, entries) => {
    for (const record of await allRecords(battles)) {
      if (record.open || !ids.includes(record.id)) continue;
      battles.delete(record.id);
      const keys = await result(entries.index(BY_BATTLE).getAllKeys(record.id));
      for (const key of keys) entries.delete(key);
    }
  });
}

export const __battleStoreTestHooks = {
  async reset(): Promise<void> {
    await transact("readwrite", async (battles, entries) => {
      battles.clear();
      entries.clear();
    });
  },
};
