/**
 * Search texts of the list views. Kept in memory only: they are there when coming back from
 * a sub-page - eg. after creating an entity - but not after a reload. The dashboard clears
 * them, as a list opened from there is a new visit.
 */
type ListSearchKey = "entities" | "expose" | "project-group-addresses" | "project-devices";

const searches = new Map<ListSearchKey, string>();

export const getListSearch = (key: ListSearchKey): string => searches.get(key) ?? "";

export const setListSearch = (key: ListSearchKey, search: string): void => {
  searches.set(key, search);
};

export const clearListSearches = (): void => {
  searches.clear();
};
