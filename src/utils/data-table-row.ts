import type { HaDataTable } from "@ha/components/data-table/ha-data-table";

interface RowScroller extends HTMLElement {
  items?: (Record<string, unknown> | undefined)[];
  element?: (index: number) => { scrollIntoView: (options?: ScrollIntoViewOptions) => void };
}

const RETRY_INTERVAL = 100;
const RETRIES = 30;

/**
 * Scroll a row of a data table into view.
 *
 * The table has no API for this, so its virtualizer is used directly - it can
 * scroll to rows that are not rendered. The table sorts and filters its data
 * asynchronously, a row just added shows up in its items only some time later:
 * the row is looked for until `isCancelled`, or for about three seconds.
 *
 * Resolves to `false` when the row was not found - eg. hidden by the search
 * filter or in a collapsed group.
 */
export const scrollDataTableRowIntoView = async (
  dataTable: HaDataTable,
  rowId: string,
  isCancelled: () => boolean = () => false,
): Promise<boolean> => {
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    if (isCancelled()) return false;
    const scroller = dataTable.shadowRoot?.querySelector<RowScroller>("lit-virtualizer");
    const index =
      scroller?.items?.findIndex((item) => item && String(item[dataTable.id]) === rowId) ?? -1;
    if (index !== -1) {
      scroller!.element?.(index)?.scrollIntoView({ block: "center" });
      return true;
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => {
      setTimeout(resolve, RETRY_INTERVAL);
    });
  }
  return false;
};
