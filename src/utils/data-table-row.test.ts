import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { HaDataTable } from "@ha/components/data-table/ha-data-table";

import { scrollDataTableRowIntoView } from "./data-table-row";

const createTable = (items: unknown[]) => {
  const scrollIntoView = vi.fn();
  const scroller = { items, element: vi.fn(() => ({ scrollIntoView })) };
  const dataTable = {
    id: "id",
    shadowRoot: { querySelector: () => scroller },
  } as unknown as HaDataTable;
  return { dataTable, scroller, scrollIntoView };
};

describe("scrollDataTableRowIntoView", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("scrolls to the index of the row in the items - group headers included", async () => {
    const { dataTable, scroller, scrollIntoView } = createTable([
      { append: true, groupHeader: "Light" },
      { id: "a" },
      { id: "b" },
    ]);
    await expect(scrollDataTableRowIntoView(dataTable, "b")).resolves.toBe(true);
    expect(scroller.element).toHaveBeenCalledWith(2);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" });
  });

  it("waits for a row the table has not sorted in yet", async () => {
    const { dataTable, scroller, scrollIntoView } = createTable([{ id: "a" }]);
    const scrolled = scrollDataTableRowIntoView(dataTable, "b");
    await vi.advanceTimersByTimeAsync(250);
    expect(scrollIntoView).not.toHaveBeenCalled();

    scroller.items = [{ id: "a" }, { id: "b" }];
    await vi.advanceTimersByTimeAsync(100);
    await expect(scrolled).resolves.toBe(true);
    expect(scroller.element).toHaveBeenCalledWith(1);
  });

  it("gives up on a row that does not show up", async () => {
    const { dataTable, scrollIntoView } = createTable([{ id: "a" }]);
    const scrolled = scrollDataTableRowIntoView(dataTable, "b");
    await vi.advanceTimersByTimeAsync(5000);
    await expect(scrolled).resolves.toBe(false);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("stops looking when cancelled", async () => {
    const { dataTable, scroller, scrollIntoView } = createTable([]);
    let cancelled = false;
    const scrolled = scrollDataTableRowIntoView(dataTable, "b", () => cancelled);
    await vi.advanceTimersByTimeAsync(100);
    cancelled = true;
    scroller.items = [{ id: "b" }];
    await vi.advanceTimersByTimeAsync(100);
    await expect(scrolled).resolves.toBe(false);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
