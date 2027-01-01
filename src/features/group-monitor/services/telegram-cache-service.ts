/**
 * Persistent cache for raw telegram dicts backed by IndexedDB (via idb-keyval).
 *
 * Stores raw `TelegramDict` objects so they can survive a page reload without a
 * round-trip to the backend. Each entry is keyed by the telegram's stable id
 * (the same slugified string used by `TelegramRow`) and stores the epoch-ms
 * timestamp alongside the dict.
 *
 * The id starts with the 16-digit epoch microseconds of the telegram, so the
 * keys sort by time. Reading a time range, counting and evicting work on key
 * ranges: reading every entry of a full cache takes seconds.
 *
 * All methods are fire-and-forget safe: callers should catch errors and treat
 * the cache as purely advisory — a miss or failure just falls back to a backend
 * query.
 */

import { clear, createStore, delMany, getMany, promisifyRequest, setMany } from "idb-keyval";
import type { TelegramDict } from "../../../types/websocket";
import { TelegramRow } from "../types/telegram-row";

/** Maximum number of telegrams kept in the persistent cache. */
export const MAX_CACHE_SIZE = 100_000;

/**
 * Entries removed beyond the cap when the cache overflows, so that trimming
 * runs once per this many writes, not per write.
 */
export const CACHE_EVICTION_HEADROOM = 5_000;

/** IDB store name — kept stable; changing it orphans existing data. */
const IDB_STORE = createStore("knx-group-monitor", "telegrams");

/** Shape of each entry stored in IndexedDB. */
interface CachedEntry {
  ts: number; // epoch milliseconds
  dict: TelegramDict;
}

/** A cached telegram with its key. */
export interface CachedTelegram {
  id: string;
  ts: number;
  dict: TelegramDict;
}

/** What the store holds, read once at startup. */
export interface CacheStartup {
  /** Key and timestamp of every entry, oldest first. */
  index: { id: string; ts: number }[];
  /** The newest entries, newest first. */
  newest: CachedTelegram[];
}

/** Keys written before telegram ids started with epoch microseconds don't match. */
const KEY_PATTERN = /^\d{16}_/;

/** The largest epoch milliseconds a key can hold. */
const MAX_KEY_MS = 9_999_999_999_999;

/** Sorts before every key of a telegram at or after `ms`, and after all earlier ones. */
const keyAt = (ms: number): string =>
  String(Math.min(Math.max(Math.ceil(ms), 0), MAX_KEY_MS) * 1000).padStart(16, "0");

/** The epoch milliseconds a key starts with. */
const msOfKey = (key: string): number => Math.floor(Number(key.slice(0, 16)) / 1000);

export class TelegramCacheService {
  /**
   * Persists a batch of telegram dicts.  Existing entries with the same key are
   * overwritten (idempotent merge, matches buffer deduplication behaviour).
   */
  async store(id: string, ts: number, dict: TelegramDict): Promise<void>;
  async store(telegrams: { id: string; ts: number; dict: TelegramDict }[]): Promise<void>;
  async store(
    idOrBatch: string | { id: string; ts: number; dict: TelegramDict }[],
    ts?: number,
    dict?: TelegramDict,
  ): Promise<void> {
    const pairs: [string, CachedEntry][] =
      typeof idOrBatch === "string"
        ? [[idOrBatch, { ts: ts!, dict: dict! }]]
        : idOrBatch.map(({ id, ts: t, dict: d }) => [id, { ts: t, dict: d }]);
    if (pairs.length === 0) return;
    await setMany(pairs, IDB_STORE);
  }

  /**
   * Returns cached dicts whose timestamp falls within any of the closed
   * `ranges`, sorted newest first. Only the entries of these ranges are read.
   */
  async loadRanges(ranges: readonly (readonly [number, number])[]): Promise<CachedTelegram[]> {
    const loaded = await Promise.all(
      ranges.map(([start, end]) =>
        // the end is inclusive: everything before the next millisecond
        this._read(IDBKeyRange.bound(keyAt(start), keyAt(Math.floor(end) + 1), false, true)),
      ),
    );
    return loaded.flat().sort((a, b) => b.ts - a.ts);
  }

  /**
   * Reads what startup needs: the key and timestamp of every entry, and the
   * dicts of the newest `limit` entries only.
   */
  async loadStartup(limit: number): Promise<CacheStartup> {
    let keys = await this._keys();
    const outdated = keys.filter((key) => !KEY_PATTERN.test(key));
    if (outdated.length > 0) {
      await this._renewKeys(outdated);
      keys = await this._keys();
    }
    const index = keys.map((id) => ({ id, ts: msOfKey(id) }));
    const firstOfNewest = keys[Math.max(0, keys.length - limit)];
    const newest =
      firstOfNewest === undefined ? [] : await this._read(IDBKeyRange.lowerBound(firstOfNewest));
    return { index, newest: newest.reverse() };
  }

  /**
   * Deletes all entries whose timestamp is strictly before `minMs`.
   */
  async evictBefore(minMs: number): Promise<void> {
    await IDB_STORE("readwrite", (store) => {
      store.delete(IDBKeyRange.upperBound(keyAt(minMs), true));
      return promisifyRequest(store.transaction);
    });
  }

  /**
   * Trims the cache to at most `maxCount` entries by deleting the oldest.
   * Returns the timestamp of the oldest surviving entry so the caller can trim
   * coverage accordingly, or `null` if no eviction was needed.
   */
  async evictToSize(maxCount: number): Promise<number | null> {
    return IDB_STORE("readwrite", async (store) => {
      const excess = (await promisifyRequest(store.count())) - maxCount;
      if (excess <= 0) return null;
      const oldest = (await promisifyRequest(store.getAllKeys(null, excess + 1))) as string[];
      const firstSurviving = oldest[excess];
      store.delete(IDBKeyRange.upperBound(firstSurviving, true));
      await promisifyRequest(store.transaction);
      return msOfKey(firstSurviving);
    });
  }

  /**
   * Keeps the cache within `MAX_CACHE_SIZE`: once it is exceeded, the cache is
   * trimmed `CACHE_EVICTION_HEADROOM` below it. Returns the timestamp of the
   * oldest surviving entry when entries were evicted, `null` otherwise.
   */
  async evictIfOverCap(): Promise<number | null> {
    if ((await this.count()) <= MAX_CACHE_SIZE) return null;
    return this.evictToSize(MAX_CACHE_SIZE - CACHE_EVICTION_HEADROOM);
  }

  /** Returns the total number of entries in the cache. */
  async count(): Promise<number> {
    return IDB_STORE("readonly", (store) => promisifyRequest(store.count()));
  }

  /** Wipes all entries from the cache. */
  async clear(): Promise<void> {
    await clear(IDB_STORE);
  }

  /** Every key, oldest first. */
  private async _keys(): Promise<string[]> {
    return IDB_STORE("readonly", (store) => promisifyRequest(store.getAllKeys())) as Promise<
      string[]
    >;
  }

  /** The entries of a key range, oldest first. */
  private async _read(range: IDBKeyRange): Promise<CachedTelegram[]> {
    const [keys, entries] = await IDB_STORE("readonly", (store) =>
      Promise.all([
        promisifyRequest(store.getAllKeys(range)) as Promise<string[]>,
        promisifyRequest(store.getAll(range)) as Promise<CachedEntry[]>,
      ]),
    );
    return keys.map((id, i) => ({ id, ts: entries[i].ts, dict: entries[i].dict }));
  }

  /**
   * Moves entries to the key their telegram has now. Coverage already claims
   * their time ranges, so they can't just be dropped.
   */
  private async _renewKeys(outdated: string[]): Promise<void> {
    const entries = (await getMany<CachedEntry>(outdated, IDB_STORE)).filter(
      (entry) => entry !== undefined, // removed by another tab in the meantime
    );
    await this.store(entries.map(({ ts, dict }) => ({ id: new TelegramRow(dict).id, ts, dict })));
    await delMany(outdated, IDB_STORE);
  }
}
