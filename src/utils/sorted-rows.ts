import type { SortingDirection } from "@ha/components/data-table/ha-data-table";

/**
 * Lets a view tell the data table that its rows are already in the order it would sort them.
 * Used by `overrides/sort-filter.ts` to skip the sort, which copies every row to a worker and
 * back - for each new row of a live list.
 */
const sortedRows = new WeakMap<object, string>();

const sortKey = (sortColumn: string, direction: SortingDirection): string =>
  `${sortColumn}:${direction}`;

export const markSorted = (
  rows: readonly object[],
  sortColumn: string,
  direction: SortingDirection,
): void => {
  sortedRows.set(rows, sortKey(sortColumn, direction));
};

export const isMarkedSorted = (
  rows: readonly object[],
  sortColumn: string,
  direction: SortingDirection,
): boolean => sortedRows.get(rows) === sortKey(sortColumn, direction);
