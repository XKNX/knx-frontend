import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramDict } from "../../../types/websocket";
import { GroupMonitorController } from "./group-monitor-controller";
import {
  getGroupMonitorInfo,
  queryTelegrams,
  subscribeKnxTelegrams,
} from "../../../services/websocket.service";

// In-memory IDB stand-in: coverage is only recorded for rows the cache holds.
const _idbStore = new Map<string, any>();

vi.mock("idb-keyval", () => ({
  createStore: () => "mock-store",
  setMany: async (pairs: [string, any][]) => {
    for (const [k, v] of pairs) _idbStore.set(k, v);
  },
  entries: async () => Array.from(_idbStore.entries()),
  delMany: async (keys: string[]) => {
    for (const k of keys) _idbStore.delete(k);
  },
  clear: async () => _idbStore.clear(),
}));

vi.mock("../../../services/websocket.service", () => ({
  getGroupMonitorInfo: vi.fn(),
  queryTelegrams: vi.fn(),
  subscribeKnxTelegrams: vi.fn(),
}));

vi.mock("../../../tools/knx-logger", () => ({
  KNXLogger: class {
    debug = vi.fn();

    info = vi.fn();

    warn = vi.fn();

    error = vi.fn();
  },
}));

const NOW = new Date("2024-01-02T00:00:00.000Z").getTime();
const MINUTE = 60_000;
const hass = {} as any;

const telegramAt = (ts: number): TelegramDict => ({
  timestamp: new Date(ts).toISOString(),
  source: "1.2.3",
  source_name: "Test Source",
  destination: "1/2/3",
  destination_name: "Test Light",
  telegramtype: "GroupValueWrite",
  direction: "Incoming",
  payload: [1],
  dpt_main: 1,
  dpt_sub: 1,
  dpt_name: "1.001",
  unit: null,
  value: "On",
});

describe("GroupMonitorController - cut-off history", () => {
  let controller: GroupMonitorController;
  let store: TelegramDict[]; // oldest first
  let recentLimit: number;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    _idbStore.clear();
    localStorage.clear();
    store = Array.from({ length: 10 }, (_, i) => telegramAt(NOW - (10 - i) * MINUTE));
    recentLimit = 4;

    vi.mocked(subscribeKnxTelegrams).mockReset();
    vi.mocked(subscribeKnxTelegrams).mockResolvedValue(async () => undefined);
    vi.mocked(getGroupMonitorInfo).mockReset();
    vi.mocked(getGroupMonitorInfo).mockImplementation(async () => ({
      project_loaded: true,
      telegram_store_status: "ready",
      recent_telegrams: [...store].reverse().slice(0, recentLimit),
    }));
    // Answers like the backend: `total_count` ignores `limit` and `offset`.
    vi.mocked(queryTelegrams).mockReset();
    vi.mocked(queryTelegrams).mockImplementation(async (_hass, params) => {
      const start = params.start_time ? Date.parse(params.start_time) : -Infinity;
      const end = params.end_time ? Date.parse(params.end_time) : Infinity;
      const matching = store.filter((t) => {
        const ts = Date.parse(t.timestamp);
        return ts >= start && ts <= end;
      });
      if (params.order_descending !== false) matching.reverse();
      const offset = params.offset ?? 0;
      const limit = params.limit ?? 100_000;
      return {
        telegrams: matching.slice(offset, offset + limit),
        total_count: matching.length,
        limit_reached: matching.length > offset + limit,
      };
    });

    controller = new GroupMonitorController({
      addController: vi.fn(),
      removeController: vi.fn(),
      requestUpdate: vi.fn(),
      updateComplete: Promise.resolve(true),
    });
  });

  afterEach(() => {
    controller.hostDisconnected();
    vi.useRealTimers();
  });

  /** Runs the initial load and lets the count query, which is not awaited, settle. */
  const setup = async () => {
    await controller.setup(hass, hass);
    await vi.advanceTimersByTimeAsync(0);
  };

  const receiveLive = (ts: number) => {
    const telegram = telegramAt(ts);
    store.push(telegram);
    vi.mocked(subscribeKnxTelegrams).mock.calls[0][1](telegram);
  };

  /** Limits a time-range load to `rows`, fetched in pages of `page`. */
  const limitHistory = (rows: number, page: number) => {
    const limits = GroupMonitorController as any;
    const original = [limits.MAX_HISTORY_ROWS, limits.HISTORY_PAGE_SIZE];
    limits.MAX_HISTORY_ROWS = rows;
    limits.HISTORY_PAGE_SIZE = page;
    return () => {
      [limits.MAX_HISTORY_ROWS, limits.HISTORY_PAGE_SIZE] = original;
    };
  };

  describe("recent load", () => {
    it("reports how many telegrams of the window were loaded", async () => {
      await setup();

      expect(controller.telegrams).toHaveLength(4);
      expect(controller.historyCutOff).toEqual({
        scope: "recent",
        loaded: 4,
        total: 10,
        startMs: NOW - 10 * MINUTE,
      });
      expect(queryTelegrams).toHaveBeenCalledTimes(1);
      // No start_time: the backend then uses the configured load window.
      expect(vi.mocked(queryTelegrams).mock.calls[0][1]).toEqual({
        end_time: store[9].timestamp,
        order_descending: false,
        limit: 1,
      });
    });

    it("reports nothing when the whole window was loaded", async () => {
      recentLimit = 100;
      await setup();

      expect(controller.telegrams).toHaveLength(10);
      expect(controller.historyCutOff).toBeNull();
    });

    it("does not count telegrams arriving between the load and the count", async () => {
      recentLimit = 100;
      vi.mocked(getGroupMonitorInfo).mockImplementation(async () => {
        const recent_telegrams = [...store].reverse();
        store.push(telegramAt(NOW + 1));
        return { project_loaded: true, recent_telegrams };
      });
      await setup();

      expect(queryTelegrams).toHaveBeenCalledTimes(1);
      expect(controller.historyCutOff).toBeNull();
    });

    it("does not query a count when nothing was loaded", async () => {
      store = [];
      await setup();

      expect(queryTelegrams).not.toHaveBeenCalled();
      expect(controller.historyCutOff).toBeNull();
    });

    it("loads as before when the count query fails", async () => {
      vi.mocked(queryTelegrams).mockRejectedValue(new Error("unknown command"));
      await setup();

      expect(controller.telegrams).toHaveLength(4);
      expect(controller.connectionError).toBeNull();
      expect(controller.historyCutOff).toBeNull();
    });

    it("counts only once an initializing store is ready", async () => {
      vi.mocked(getGroupMonitorInfo).mockResolvedValueOnce({
        project_loaded: true,
        telegram_store_status: "initializing",
        recent_telegrams: [],
      });
      await setup();
      expect(controller.storeInitializing).toBe(true);
      expect(queryTelegrams).not.toHaveBeenCalled();
      expect(controller.historyCutOff).toBeNull();

      await vi.advanceTimersByTimeAsync(2_000);
      expect(controller.historyCutOff).toMatchObject({ loaded: 4, total: 10 });
    });

    it("stays dismissed when live telegrams arrive and after a reload", async () => {
      await setup();
      controller.dismissHistoryCutOff();
      expect(controller.historyCutOff).toBeNull();

      receiveLive(NOW + 1);
      expect(controller.telegrams).toHaveLength(5);
      expect(controller.historyCutOff).toBeNull();

      await controller.reload(hass);
      await vi.advanceTimersByTimeAsync(0);
      expect(controller.historyCutOff).toBeNull();
    });

    it("does not count again for live telegrams", async () => {
      await setup();
      const cutOff = controller.historyCutOff;
      receiveLive(NOW + 1);
      await vi.advanceTimersByTimeAsync(2_000);

      expect(queryTelegrams).toHaveBeenCalledTimes(1);
      expect(controller.historyCutOff).toBe(cutOff);
    });

    it("is gone once the telegrams are cleared", async () => {
      await setup();
      controller.clearTelegrams();
      expect(controller.historyCutOff).toBeNull();
    });
  });

  describe("loading older telegrams", () => {
    it("loads the rest of the window, keeps the live view and drops the notice", async () => {
      await setup();
      await controller.loadOlderTelegrams(hass, 10);

      expect(controller.telegrams).toHaveLength(10);
      expect(controller.timeRangeFilter).toEqual({ startMs: NOW - 10 * MINUTE, endMs: undefined });
      expect(controller.isPaused).toBe(false);
      expect(controller.historyCutOff).toBeNull();

      controller.clearTimeRangeFilter();
      expect(controller.historyCutOff).toBeNull();

      // The older rows are still buffered, so a reload has nothing to report either.
      await controller.reload(hass);
      await vi.advanceTimersByTimeAsync(0);
      expect(controller.telegrams).toHaveLength(10);
      expect(controller.historyCutOff).toBeNull();
    });

    it("keeps the notice when loading them fails", async () => {
      await setup();
      vi.mocked(queryTelegrams).mockRejectedValue(new Error("Database error: boom"));
      await controller.loadOlderTelegrams(hass, 10);

      expect(controller.telegrams).toHaveLength(4);
      expect(controller.historyCutOff).toMatchObject({ scope: "recent", loaded: 4, total: 10 });
    });
  });

  describe("time range", () => {
    let restoreLimits: () => void;

    beforeEach(() => {
      restoreLimits = limitHistory(6, 3);
    });

    afterEach(() => restoreLimits());

    const applyRange = (fromMinutes: number, toMinutes: number) =>
      controller.applyTimeRangeFilter(
        hass,
        NOW - fromMinutes * MINUTE,
        NOW - toMinutes * MINUTE,
        null,
      );

    it("reports a range that hits the row cap", async () => {
      await applyRange(10, 2);

      expect(controller.telegrams).toHaveLength(6);
      expect(controller.historyWarning).toBe("partial_load");
      expect(controller.historyCutOff).toEqual({
        scope: "range",
        loaded: 6,
        total: 9,
        startMs: NOW - 10 * MINUTE,
      });
    });

    it("reports nothing for a completely loaded range, even if the recent load was cut off", async () => {
      await setup();
      expect(controller.historyCutOff?.scope).toBe("recent");

      await applyRange(9, 6);
      expect(controller.historyCutOff).toBeNull();

      controller.clearTimeRangeFilter();
      expect(controller.historyCutOff?.scope).toBe("recent");
    });

    it("can be dismissed", async () => {
      await applyRange(10, 2);
      controller.dismissHistoryCutOff();
      expect(controller.historyCutOff).toBeNull();
    });

    it("keeps the loaded rows and the panel warning when the count fails", async () => {
      const answer = vi.mocked(queryTelegrams).getMockImplementation()!;
      vi.mocked(queryTelegrams).mockImplementation(async (h, params) => {
        if (params.limit === 1) throw new Error("Database error: boom");
        return answer(h, params);
      });
      await applyRange(10, 2);

      expect(controller.telegrams).toHaveLength(6);
      expect(controller.historyLoading).toBe(false);
      expect(controller.historyWarning).toBe("partial_load");
      expect(controller.historyCutOff).toBeNull();
    });
  });
});
