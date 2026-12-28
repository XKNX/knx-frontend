import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramDict } from "../../../types/websocket";
import { isMarkedSorted } from "../../../utils/sorted-rows";
import { GroupMonitorController } from "./group-monitor-controller";

vi.mock("@ha/common/dom/get_main_window", () => ({ mainWindow: { location: { search: "" } } }));
vi.mock("@ha/common/navigate", () => ({ navigate: vi.fn() }));

const telegram = (second: number, source = "1.1.1"): TelegramDict =>
  ({
    timestamp: `2024-01-01T10:00:${String(second).padStart(2, "0")}.000250+00:00`,
    source,
    source_name: "",
    destination: "1/1/1",
    destination_name: "",
    telegramtype: "GroupValueWrite",
    direction: "Incoming",
    payload: 1,
    value: "On",
  }) as unknown as TelegramDict;

describe("GroupMonitorController live telegrams", () => {
  let controller: GroupMonitorController;
  let requestUpdate: ReturnType<typeof vi.fn>;
  const receive = (dict: TelegramDict) => (controller as any)._handleIncomingTelegram(dict);
  const rows = () => controller.getFilteredTelegramsAndDistinctValues().filteredTelegrams;
  const seconds = () => rows().map((row) => row.timestamp.getUTCSeconds());

  beforeEach(() => {
    vi.useFakeTimers();
    requestUpdate = vi.fn();
    controller = new GroupMonitorController({ addController: vi.fn(), requestUpdate } as any);
    vi.spyOn((controller as any)._cache, "store").mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows a single telegram at once and a burst in one more update", () => {
    receive(telegram(1));
    expect(requestUpdate).toHaveBeenCalledTimes(1);
    receive(telegram(2));
    receive(telegram(3));
    expect(requestUpdate).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(250);
    expect(requestUpdate).toHaveBeenCalledTimes(2);
    expect(seconds()).toEqual([3, 2, 1]);
    vi.advanceTimersByTime(1000);
    expect(requestUpdate).toHaveBeenCalledTimes(2);
    receive(telegram(4));
    expect(requestUpdate).toHaveBeenCalledTimes(3);
  });

  it("requests no update after disconnecting", () => {
    (controller as any)._flushPendingCacheWrites = vi.fn();
    receive(telegram(1));
    receive(telegram(2));
    controller.hostDisconnected();
    vi.advanceTimersByTime(1000);
    expect(requestUpdate).toHaveBeenCalledTimes(1);
  });

  it("sorts by time in both directions, also telegrams arriving late", () => {
    for (const second of [1, 5, 3]) receive(telegram(second));
    expect(seconds()).toEqual([5, 3, 1]);
    expect(rows().map((row) => row.offset)).toEqual([2_000_000, 2_000_000, null]);
    expect(isMarkedSorted(rows(), "timestampIso", "desc")).toBe(true);

    controller.sortDirection = "asc";
    expect(seconds()).toEqual([1, 3, 5]);
    expect(rows().map((row) => row.offset)).toEqual([null, 2_000_000, 2_000_000]);
    expect(isMarkedSorted(rows(), "timestampIso", "asc")).toBe(true);
    expect(controller.telegrams.map((row) => row.timestamp.getUTCSeconds())).toEqual([1, 3, 5]);
  });

  it("leaves other sort columns to the data table", () => {
    receive(telegram(1, "1.1.2"));
    receive(telegram(2, "1.1.1"));
    controller.sortColumn = "sourceAddress";
    controller.sortDirection = "asc";
    expect(rows().map((row) => row.sourceAddress)).toEqual(["1.1.1", "1.1.2"]);
    expect(isMarkedSorted(rows(), "sourceAddress", "asc")).toBe(false);
  });

  it("sorts filtered telegrams and measures their offset to each other", () => {
    receive(telegram(1, "1.1.1"));
    receive(telegram(2, "1.1.2"));
    receive(telegram(4, "1.1.1"));
    controller.setFilterFieldValue("source", ["1.1.1"], { prefix: "/knx", path: "/" } as any);
    expect(seconds()).toEqual([4, 1]);
    expect(rows()[0].offset).toBe(3_000_000);
  });
});
