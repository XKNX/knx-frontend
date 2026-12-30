import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramDict } from "../../../types/websocket";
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
  const receive = (dict: TelegramDict) => (controller as any)._handleIncomingTelegram(dict);
  const rows = () => controller.getFilteredTelegramsAndDistinctValues().filteredTelegrams;
  const seconds = () => rows().map((row) => row.timestamp.getUTCSeconds());

  beforeEach(() => {
    vi.useFakeTimers();
    controller = new GroupMonitorController({
      addController: vi.fn(),
      requestUpdate: vi.fn(),
    } as any);
    vi.spyOn((controller as any)._cache, "store").mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sorts by time in both directions, also telegrams arriving late", () => {
    for (const second of [1, 5, 3]) receive(telegram(second));
    expect(seconds()).toEqual([5, 3, 1]);
    expect(rows().map((row) => row.offset)).toEqual([2_000_000, 2_000_000, null]);

    controller.sortDirection = "asc";
    expect(seconds()).toEqual([1, 3, 5]);
    expect(rows().map((row) => row.offset)).toEqual([null, 2_000_000, 2_000_000]);
    expect(controller.telegrams.map((row) => row.timestamp.getUTCSeconds())).toEqual([1, 3, 5]);
  });

  it("measures the time between telegrams when the clocks go back", () => {
    receive({ ...telegram(0), timestamp: "2026-10-25T02:50:00.000250+02:00" });
    receive({ ...telegram(0), timestamp: "2026-10-25T02:10:00.000250+01:00" });
    expect(rows().map((row) => row.offset)).toEqual([20 * 60 * 1_000_000, null]);
  });

  it("sorts by other columns", () => {
    receive(telegram(1, "1.1.2"));
    receive(telegram(2, "1.1.1"));
    controller.sortColumn = "sourceAddress";
    controller.sortDirection = "asc";
    expect(rows().map((row) => row.sourceAddress)).toEqual(["1.1.1", "1.1.2"]);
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
