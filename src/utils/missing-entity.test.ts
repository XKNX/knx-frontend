import type { HassEntityState } from "home-assistant-js-websocket";
import { describe, expect, it } from "vitest";

import type { EntityRegistryEntry } from "@ha/data/entity/entity_registry";

import { isMissingEntity } from "./missing-entity";

const registry = [{ entity_id: "light.registered" }] as EntityRegistryEntry[];
const state = { entity_id: "light.any", state: "on" } as HassEntityState;

describe("isMissingEntity", () => {
  it("reports an entity with neither state nor registry entry", () => {
    expect(isMissingEntity("light.gone", undefined, registry, "RUNNING")).toBe(true);
  });

  it("accepts an entity with a state but no registry entry", () => {
    expect(isMissingEntity("light.yaml", state, registry, "RUNNING")).toBe(false);
  });

  it("accepts a registered entity without a state", () => {
    expect(isMissingEntity("light.registered", undefined, registry, "RUNNING")).toBe(false);
  });

  it("reports nothing before the states are loaded", () => {
    expect(isMissingEntity("light.gone", null, registry, "RUNNING")).toBe(false);
  });

  it("reports nothing before the registry is loaded", () => {
    expect(isMissingEntity("light.gone", undefined, undefined, "RUNNING")).toBe(false);
  });

  it.each(["NOT_RUNNING", "STARTING"] as const)("reports nothing in core state %s", (coreState) => {
    expect(isMissingEntity("light.gone", undefined, registry, coreState)).toBe(false);
  });
});
