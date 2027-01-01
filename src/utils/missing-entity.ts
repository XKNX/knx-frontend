import { STATE_RUNNING } from "home-assistant-js-websocket";
import type { HassConfig, HassEntityState } from "home-assistant-js-websocket";

import type { EntityRegistryEntry } from "@ha/data/entity/entity_registry";

/**
 * Whether an entity does not exist (anymore): it has neither a state nor a registry entry.
 *
 * - Without a registry entry, but with a state: an entity without a unique ID.
 * - With a registry entry, but without a state: disabled, or its integration is not loaded.
 *
 * Nothing is reported missing until this can be told for sure: `entityState` is null and
 * `registryEntry` is undefined while they are loading, and entities may get their state only
 * once Home Assistant has started.
 * @param registryEntry null for an entity without a registry entry
 */
export const isMissingEntity = (
  entityState: HassEntityState | null | undefined,
  registryEntry: EntityRegistryEntry | null | undefined,
  coreState: HassConfig["state"],
): boolean => entityState === undefined && registryEntry === null && coreState === STATE_RUNNING;
