import { describe, expect, it } from "vitest";

import { dropUnavailableSelections } from "./list-filters";

describe("dropUnavailableSelections", () => {
  const options = { area: [{ id: "kitchen" }, { id: "office" }], domain: [{ id: "light" }] };

  it("keeps selections which are offered", () => {
    const filters = { area: ["kitchen"], domain: ["light"] };
    expect(dropUnavailableSelections(filters, options)).toEqual(filters);
  });

  it("drops single selections and selections of unknown filters", () => {
    expect(
      dropUnavailableSelections({ area: ["deleted", "office"], label: ["gone"] }, options),
    ).toEqual({ area: ["office"], label: [] });
  });

  it("handles filters without a selection", () => {
    expect(dropUnavailableSelections({ area: undefined }, options)).toEqual({ area: undefined });
    expect(dropUnavailableSelections({}, options)).toEqual({});
  });
});
