import { describe, expect, it } from "vitest";

import { clearCreatedEntity, setCreatedEntity, takeCreatedEntity } from "./created-entity";

describe("created entity hand-over", () => {
  it("hands the created entity out once", () => {
    setCreatedEntity("light.kitchen");
    expect(takeCreatedEntity()).toBe("light.kitchen");
    expect(takeCreatedEntity()).toBeUndefined();
  });

  it("keeps the entity created last", () => {
    setCreatedEntity("light.kitchen");
    setCreatedEntity("switch.outlet");
    expect(takeCreatedEntity()).toBe("switch.outlet");
  });

  it("can be cleared", () => {
    setCreatedEntity("light.kitchen");
    clearCreatedEntity();
    expect(takeCreatedEntity()).toBeUndefined();
  });
});
