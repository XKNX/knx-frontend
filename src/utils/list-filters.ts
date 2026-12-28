import type { DataTableFiltersValues } from "@ha/data/data_table_filters";

/**
 * Drop selections the filter pane does not offer (anymore) - eg. of an area deleted since
 * the filters were stored. They could not be seen or deselected there, but would hide rows.
 */
export const dropUnavailableSelections = (
  filters: DataTableFiltersValues,
  options: Record<string, { id: string }[]>,
): DataTableFiltersValues =>
  Object.fromEntries(
    Object.entries(filters).map(([key, selected]) => [
      key,
      Array.isArray(selected)
        ? selected.filter((id) => options[key]?.some((option) => option.id === id))
        : selected,
    ]),
  );
