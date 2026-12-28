import { readFileSync } from "fs";
import { resolve } from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as upstream from "@ha/components/data-table/sort-filter";
import { markSorted } from "../utils/sorted-rows";
import { sortData } from "./sort-filter";

vi.mock("@ha/components/data-table/sort-filter", () => ({
  filterData: vi.fn(),
  sortData: vi.fn(async (data) => [...data]),
}));

describe("sort-filter override", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses rows marked as sorted as they are", async () => {
    const rows = [{ id: "b" }, { id: "a" }];
    markSorted(rows, "id", "desc");
    expect(await sortData(rows, {}, "desc", "id")).toBe(rows);
    expect(upstream.sortData).not.toHaveBeenCalled();
  });

  it("sorts rows that are not marked, or marked for another order", async () => {
    const rows = [{ id: "b" }, { id: "a" }];
    await sortData(rows, {}, "desc", "id", "en");
    expect(upstream.sortData).toHaveBeenLastCalledWith(rows, {}, "desc", "id", "en");
    markSorted(rows, "id", "desc");
    await sortData(rows, {}, "asc", "id");
    await sortData(rows, {}, "desc", "name");
    await sortData([...rows], {}, "desc", "id");
    expect(upstream.sortData).toHaveBeenCalledTimes(4);
  });

  it("matches the import in ha-data-table", () => {
    const source = readFileSync(
      resolve(__dirname, "../../homeassistant-frontend/src/components/data-table/ha-data-table.ts"),
      "utf-8",
    );
    // `test` of the entry in build-scripts/overrides.cjs
    expect(source).toMatch(/import \{ filterData, sortData \} from "\.\/sort-filter";/);
  });
});
