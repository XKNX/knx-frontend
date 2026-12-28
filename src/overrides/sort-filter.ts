/**
 * Replaces `sort-filter` for `ha-data-table`, see `build-scripts/overrides.cjs`.
 *
 * Same as upstream, but rows marked as sorted are used as they are. Upstream always sorts in
 * a worker. Copying 25,000 rows there and back blocks the page longer than everything else an
 * update of the group monitor does.
 */
import { filterData, sortData as sortDataInWorker } from "@ha/components/data-table/sort-filter";
import { isMarkedSorted } from "../utils/sorted-rows";

export { filterData };

export const sortData: typeof sortDataInWorker = (data, column, direction, sortColumn, language) =>
  isMarkedSorted(data, sortColumn, direction)
    ? Promise.resolve(data)
    : sortDataInWorker(data, column, direction, sortColumn, language);
