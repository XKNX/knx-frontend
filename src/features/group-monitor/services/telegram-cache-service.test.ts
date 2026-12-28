import { describe, it, expect, beforeEach, vi } from "vitest";

import {
  TelegramCacheService,
  MAX_CACHE_SIZE,
  CACHE_EVICTION_HEADROOM,
} from "./telegram-cache-service";
import type { TelegramDict } from "../../../types/websocket";
import { TelegramRow } from "../types/telegram-row";
import { idbMock } from "../../../../test/mocks/idb-keyval";

vi.mock("idb-keyval", () => import("../../../../test/mocks/idb-keyval"));

/** A key as the group monitor derives it: epoch microseconds, source and destination. */
const key = (ts: number, source = "1_1_1") =>
  `${String(ts * 1000).padStart(16, "0")}_${source}_0_0_1`;

function makeDict(timestamp: string): TelegramDict {
  return {
    timestamp,
    source: "1.1.1",
    source_name: "",
    destination: "0/0/1",
    destination_name: "",
    direction: "Incoming",
    telegramtype: "GroupValueWrite",
    payload: [0],
    dpt_main: 1,
    dpt_sub: 1,
    dpt_name: "DPT-1",
    unit: null,
    value: false,
    data_secure: false,
  };
}

describe("TelegramCacheService", () => {
  let svc: TelegramCacheService;

  beforeEach(() => {
    idbMock.reset();
    svc = new TelegramCacheService();
  });

  /** Everything the store holds, newest first. */
  const loadAll = () => svc.loadRanges([[0, Infinity]]);

  describe("store", () => {
    it("stores a single entry and loads it back", async () => {
      const dict = makeDict("2024-01-01T12:00:00.000Z");
      await svc.store(key(1000), 1000, dict);
      const loaded = await loadAll();
      expect(loaded).toHaveLength(1);
      expect(loaded[0].id).toBe(key(1000));
      expect(loaded[0].ts).toBe(1000);
      expect(loaded[0].dict.timestamp).toBe("2024-01-01T12:00:00.000Z");
    });

    it("stores a batch and returns all entries", async () => {
      await svc.store([
        { id: key(100), ts: 100, dict: makeDict("2024-01-01T00:00:00.000Z") },
        { id: key(200), ts: 200, dict: makeDict("2024-01-01T00:00:01.000Z") },
        { id: key(300), ts: 300, dict: makeDict("2024-01-01T00:00:02.000Z") },
      ]);
      const loaded = await loadAll();
      expect(loaded).toHaveLength(3);
    });

    it("returns entries sorted newest-first", async () => {
      await svc.store([
        { id: key(100), ts: 100, dict: makeDict("2024-01-01T00:00:00.000Z") },
        { id: key(300), ts: 300, dict: makeDict("2024-01-01T00:00:02.000Z") },
        { id: key(200), ts: 200, dict: makeDict("2024-01-01T00:00:01.000Z") },
      ]);
      const loaded = await loadAll();
      expect(loaded.map((e) => e.ts)).toEqual([300, 200, 100]);
    });

    it("overwrites an existing entry with the same key (idempotent)", async () => {
      const dict1 = makeDict("2024-01-01T00:00:00.000Z");
      const dict2 = { ...dict1, source_name: "Renamed" };
      await svc.store(key(100), 100, dict1);
      await svc.store(key(100), 100, dict2);
      const loaded = await loadAll();
      expect(loaded).toHaveLength(1);
      expect(loaded[0].dict.source_name).toBe("Renamed");
    });

    it("returns empty array when cache is empty", async () => {
      expect(await loadAll()).toEqual([]);
    });
  });

  describe("evictBefore", () => {
    it("removes entries strictly before minMs", async () => {
      await svc.store([
        { id: key(100), ts: 100, dict: makeDict("2024-01-01T00:00:00.000Z") },
        { id: key(200), ts: 200, dict: makeDict("2024-01-01T00:00:01.000Z") },
        { id: key(300), ts: 300, dict: makeDict("2024-01-01T00:00:02.000Z") },
      ]);
      await svc.evictBefore(200);
      const loaded = await loadAll();
      expect(loaded.map((e) => e.ts)).toEqual([300, 200]);
    });

    it("keeps entries at exactly minMs", async () => {
      await svc.store(key(200), 200, makeDict("2024-01-01T00:00:01.000Z"));
      await svc.evictBefore(200);
      expect(await svc.count()).toBe(1);
    });

    it("is a no-op when all entries are newer", async () => {
      await svc.store(key(500), 500, makeDict("2024-01-01T00:00:05.000Z"));
      await svc.evictBefore(200);
      expect(await svc.count()).toBe(1);
    });
  });

  describe("evictToSize", () => {
    it("trims oldest entries when over maxCount", async () => {
      await svc.store([
        { id: key(100), ts: 100, dict: makeDict("2024-01-01T00:00:00.000Z") },
        { id: key(200), ts: 200, dict: makeDict("2024-01-01T00:00:01.000Z") },
        { id: key(300), ts: 300, dict: makeDict("2024-01-01T00:00:02.000Z") },
        { id: key(400), ts: 400, dict: makeDict("2024-01-01T00:00:03.000Z") },
        { id: key(500), ts: 500, dict: makeDict("2024-01-01T00:00:04.000Z") },
      ]);
      await svc.evictToSize(3);
      const loaded = await loadAll();
      expect(loaded).toHaveLength(3);
      expect(loaded.map((e) => e.ts)).toEqual([500, 400, 300]);
    });

    it("returns the oldest surviving timestamp when eviction occurs", async () => {
      await svc.store([
        { id: key(100), ts: 100, dict: makeDict("2024-01-01T00:00:00.000Z") },
        { id: key(200), ts: 200, dict: makeDict("2024-01-01T00:00:01.000Z") },
        { id: key(300), ts: 300, dict: makeDict("2024-01-01T00:00:02.000Z") },
      ]);
      const oldest = await svc.evictToSize(2);
      expect(oldest).toBe(200); // the second entry is now the oldest surviving
    });

    it("returns null when at or below maxCount", async () => {
      await svc.store(key(100), 100, makeDict("2024-01-01T00:00:00.000Z"));
      const result = await svc.evictToSize(3);
      expect(result).toBeNull();
      expect(await svc.count()).toBe(1);
    });
  });

  describe("evictIfOverCap", () => {
    const seed = (count: number) =>
      svc.store(
        Array.from({ length: count }, (_, i) => ({
          id: key(i),
          ts: i,
          dict: makeDict("2024-01-01T00:00:00.000Z"),
        })),
      );

    it("keeps everything up to the cap", async () => {
      await seed(MAX_CACHE_SIZE);
      expect(await svc.evictIfOverCap()).toBeNull();
      expect(idbMock.entries.size).toBe(MAX_CACHE_SIZE);
    });

    it("trims the oldest entries to headroom below the cap without reading any telegram", async () => {
      await seed(MAX_CACHE_SIZE + 1);
      const oldestSurviving = await svc.evictIfOverCap();

      const target = MAX_CACHE_SIZE - CACHE_EVICTION_HEADROOM;
      expect(idbMock.entries.size).toBe(target);
      expect(oldestSurviving).toBe(MAX_CACHE_SIZE + 1 - target);
      expect(idbMock.entries.has(key(0))).toBe(false);
      expect(idbMock.entries.has(key(oldestSurviving! - 1))).toBe(false);
      expect(idbMock.entries.has(key(oldestSurviving!))).toBe(true);
      expect(idbMock.entries.has(key(MAX_CACHE_SIZE))).toBe(true);
      expect(idbMock.valuesRead).toBe(0);
    });
  });

  describe("loadRanges with one range", () => {
    it("returns only entries within [startMs, endMs]", async () => {
      await svc.store([
        { id: key(100), ts: 100, dict: makeDict("2024-01-01T00:00:00.000Z") },
        { id: key(200), ts: 200, dict: makeDict("2024-01-01T00:00:01.000Z") },
        { id: key(300), ts: 300, dict: makeDict("2024-01-01T00:00:02.000Z") },
        { id: key(400), ts: 400, dict: makeDict("2024-01-01T00:00:03.000Z") },
      ]);
      const result = await svc.loadRanges([[200, 300]]);
      expect(result.map((e) => e.ts)).toEqual([300, 200]);
    });

    it("returns entries sorted newest first", async () => {
      await svc.store([
        { id: key(100), ts: 100, dict: makeDict("2024-01-01T00:00:00.000Z") },
        { id: key(200), ts: 200, dict: makeDict("2024-01-01T00:00:01.000Z") },
        { id: key(300), ts: 300, dict: makeDict("2024-01-01T00:00:02.000Z") },
      ]);
      const result = await svc.loadRanges([[100, 300]]);
      expect(result.map((e) => e.ts)).toEqual([300, 200, 100]);
    });

    it("returns empty array when no entries match the range", async () => {
      await svc.store(key(100), 100, makeDict("2024-01-01T00:00:00.000Z"));
      expect(await svc.loadRanges([[500, 1000]])).toEqual([]);
    });
  });

  describe("loadRanges", () => {
    const seed = () =>
      svc.store([
        { id: key(100), ts: 100, dict: makeDict("2024-01-01T00:00:00.000Z") },
        { id: key(200), ts: 200, dict: makeDict("2024-01-01T00:00:01.000Z") },
        { id: key(300), ts: 300, dict: makeDict("2024-01-01T00:00:02.000Z") },
        { id: key(400), ts: 400, dict: makeDict("2024-01-01T00:00:03.000Z") },
      ]);

    it("returns the entries of every range, newest first, and reads no others", async () => {
      await seed();
      const result = await svc.loadRanges([
        [100, 150],
        [300, 400],
      ]);
      expect(result.map((e) => e.ts)).toEqual([400, 300, 100]);
      expect(idbMock.valuesRead).toBe(3);
    });

    it("includes every microsecond of the last millisecond", async () => {
      await svc.store([
        { id: "0000000000200999_1_1_1_0_0_1", ts: 200, dict: makeDict("") },
        { id: "0000000000201000_1_1_1_0_0_1", ts: 201, dict: makeDict("") },
      ]);
      expect((await svc.loadRanges([[100, 200]])).map((e) => e.ts)).toEqual([200]);
    });

    it("does not read the store for no ranges", async () => {
      await seed();
      expect(await svc.loadRanges([])).toEqual([]);
      expect(idbMock.reads).toBe(0);
    });
  });

  describe("loadStartup", () => {
    it("returns every key with its timestamp and only the newest dicts", async () => {
      await svc.store([
        { id: key(200), ts: 200, dict: makeDict("2024-01-01T00:00:01.000Z") },
        { id: key(100), ts: 100, dict: makeDict("2024-01-01T00:00:00.000Z") },
        { id: key(300), ts: 300, dict: makeDict("2024-01-01T00:00:02.000Z") },
      ]);
      const { index, newest } = await svc.loadStartup(2);

      expect(index).toEqual([
        { id: key(100), ts: 100 },
        { id: key(200), ts: 200 },
        { id: key(300), ts: 300 },
      ]);
      expect(newest.map((e) => e.ts)).toEqual([300, 200]);
      expect(newest[0].dict.timestamp).toBe("2024-01-01T00:00:02.000Z");
      expect(idbMock.valuesRead).toBe(2);
    });

    it("renews keys written before they started with epoch microseconds", async () => {
      const old = makeDict("2026-08-01T10:00:00.123456+02:00");
      const current = makeDict("2026-10-01T10:00:00.000000+02:00");
      const oldTs = Date.parse(old.timestamp);
      const currentTs = Date.parse(current.timestamp);
      await svc.store("2026_08_01t10_00_00_123456_02_00_1_1_1_0_0_1", oldTs, old);
      await svc.store(new TelegramRow(current).id, currentTs, current);

      const { index, newest } = await svc.loadStartup(1);

      expect(index).toEqual([
        { id: new TelegramRow(old).id, ts: oldTs },
        { id: new TelegramRow(current).id, ts: currentTs },
      ]);
      expect(newest.map((e) => e.dict)).toEqual([current]);
      expect((await svc.loadRanges([[oldTs, oldTs]])).map((e) => e.dict)).toEqual([old]);
    });

    it("returns everything when the store is smaller than the limit", async () => {
      await svc.store(key(100), 100, makeDict("2024-01-01T00:00:00.000Z"));
      const { index, newest } = await svc.loadStartup(10);
      expect(index).toHaveLength(1);
      expect(newest).toHaveLength(1);
    });

    it("handles an empty store", async () => {
      expect(await svc.loadStartup(10)).toEqual({ index: [], newest: [] });
    });
  });

  describe("count", () => {
    it("returns 0 on an empty store", async () => {
      expect(await svc.count()).toBe(0);
    });

    it("returns the correct count after storing entries", async () => {
      await svc.store(key(100), 100, makeDict("2024-01-01T00:00:00.000Z"));
      await svc.store(key(200), 200, makeDict("2024-01-01T00:00:01.000Z"));
      expect(await svc.count()).toBe(2);
    });
  });

  describe("clear", () => {
    it("removes all entries", async () => {
      await svc.store(key(100), 100, makeDict("2024-01-01T00:00:00.000Z"));
      await svc.store(key(200), 200, makeDict("2024-01-01T00:00:01.000Z"));
      await svc.clear();
      expect(await svc.count()).toBe(0);
    });
  });

  describe("MAX_CACHE_SIZE", () => {
    it("exports the expected cap", () => {
      expect(MAX_CACHE_SIZE).toBe(100_000);
    });
  });
});
