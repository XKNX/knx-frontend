import type { GroupRange } from "../types/websocket";

/** Group addresses by range key, for the ranges which directly contain group addresses. */
export const getSelectableRanges = (
  groupRanges: Record<string, GroupRange>,
): Map<string, string[]> => {
  const result = new Map<string, string[]>();
  const walk = (ranges: Record<string, GroupRange>) => {
    Object.entries(ranges).forEach(([key, range]) => {
      if (range.group_addresses.length > 0) {
        result.set(key, range.group_addresses);
      }
      walk(range.group_ranges);
    });
  };
  walk(groupRanges);
  return result;
};
