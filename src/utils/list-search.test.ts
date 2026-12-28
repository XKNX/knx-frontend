import { beforeEach, describe, expect, it } from "vitest";

import { clearListSearches, getListSearch, setListSearch } from "./list-search";

describe("list search", () => {
  beforeEach(clearListSearches);

  it("keeps a search per list until all are cleared", () => {
    setListSearch("entities", "kitchen");
    setListSearch("expose", "office");
    expect(getListSearch("entities")).toBe("kitchen");
    expect(getListSearch("expose")).toBe("office");
    expect(getListSearch("project-devices")).toBe("");

    clearListSearches();
    expect(getListSearch("entities")).toBe("");
    expect(getListSearch("expose")).toBe("");
  });

  it("does not write to the browser storage, so a reload starts empty", () => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    setListSearch("entities", "kitchen");
    expect(window.sessionStorage).toHaveLength(0);
    expect(window.localStorage).toHaveLength(0);
  });
});
