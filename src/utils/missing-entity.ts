import { STATE_RUNNING } from "home-assistant-js-websocket";
import type { HassConfig, HassEntityState } from "home-assistant-js-websocket";

import type { EntityRegistryEntry } from "@ha/data/entity/entity_registry";

/**
 * Whether an entity does not exist (anymore): it has neither a state nor a registry entry.
 *
 * - Without a registry entry, but with a state: an entity without a unique ID.
 * - With a registry entry, but without a state: disabled, or its integration is not loaded.
 *
 * Nothing is reported missing until this can be told for sure: `registry` is undefined while
 * it is loading, and entities may get their state only once Home Assistant has started.
 */
export const isMissingEntity = (
  entityId: string,
  entityState: HassEntityState | undefined,
  registry: EntityRegistryEntry[] | undefined,
  coreState: HassConfig["state"],
): boolean =>
  !entityState &&
  coreState === STATE_RUNNING &&
  !!registry &&
  !registry.some((entry) => entry.entity_id === entityId);
