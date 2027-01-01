import type { HassEntityState } from "home-assistant-js-websocket";
import { describe, expect, it } from "vitest";

import type { EntityRegistryEntry } from "@ha/data/entity/entity_registry";

import { isMissingEntity } from "./missing-entity";

const registryEntry = { entity_id: "light.registered" } as EntityRegistryEntry;
const state = { entity_id: "light.any", state: "on" } as HassEntityState;

describe("isMissingEntity", () => {
  it("reports an entity with neither state nor registry entry", () => {
    expect(isMissingEntity(undefined, null, "RUNNING")).toBe(true);
  });

  it("accepts an entity with a state but no registry entry", () => {
    expect(isMissingEntity(state, null, "RUNNING")).toBe(false);
  });

  it("accepts a registered entity without a state", () => {
    expect(isMissingEntity(undefined, registryEntry, "RUNNING")).toBe(false);
  });

  it("reports nothing before the states are loaded", () => {
    expect(isMissingEntity(null, null, "RUNNING")).toBe(false);
  });

  it("reports nothing before the registry entry is loaded", () => {
    expect(isMissingEntity(undefined, undefined, "RUNNING")).toBe(false);
  });

  it.each(["NOT_RUNNING", "STARTING"] as const)("reports nothing in core state %s", (coreState) => {
    expect(isMissingEntity(undefined, null, coreState)).toBe(false);
  });
});
