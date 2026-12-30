import { createContext, ContextProvider } from "@lit/context";
import type { ReactiveElement } from "lit";
import type { UnsubscribeFunc } from "home-assistant-js-websocket";

import { computeDomain } from "@ha/common/entity/compute_domain";
import { subscribeEntityRegistryEntries } from "@ha/data/entity/entity_registry";
import type { EntityRegistryEntry, ExtEntityRegistryEntry } from "@ha/data/entity/entity_registry";
import { findRelated } from "@ha/data/search";
import type { HomeAssistant } from "@ha/types";

import { getEntitiesByGroup } from "../services/websocket.service";
import { KNXLogger } from "../tools/knx-logger";
import type { KNXEntityIdentifier } from "../types/websocket";

const logger = new KNXLogger("knx-entities-by-group-context");

type EntitiesByGroupIdentifiers = Record<string, KNXEntityIdentifier[]>;

export interface RelatedEntity {
  entity_id: string;
  /** UI entity (editable in the panel) or YAML entity */
  ui: boolean;
  /** disabled in the entity registry - has no state object */
  disabled: boolean;
}

/** Entities using a group address, UI entities first. */
export type EntitiesByGroup = Record<string, RelatedEntity[]>;

const compareRelatedEntities = (a: RelatedEntity, b: RelatedEntity): number =>
  Number(b.ui) - Number(a.ui) || a.entity_id.localeCompare(b.entity_id);

/**
 * Resolve the backend identifiers of each group address to entity ids.
 *
 * The backend only knows platform and unique_id; the entity registry maps these to
 * entity ids and accounts for renames. Identifiers without a registry entry are dropped.
 */
export const mapEntitiesByGroup = (
  entitiesByGroup: EntitiesByGroupIdentifiers,
  entityRegistry: EntityRegistryEntry[],
): EntitiesByGroup => {
  const entityIdsByIdentifier = new Map<string, string[]>();
  entityRegistry.forEach((entry) => {
    if (entry.platform !== "knx") {
      return;
    }
    const identifier = `${computeDomain(entry.entity_id)}:${entry.unique_id}`;
    entityIdsByIdentifier.set(identifier, [
      ...(entityIdsByIdentifier.get(identifier) ?? []),
      entry.entity_id,
    ]);
  });

  return Object.fromEntries(
    Object.entries(entitiesByGroup).map(([groupAddress, identifiers]) => {
      const byEntityId = new Map<string, RelatedEntity>();
      identifiers.forEach((identifier) => {
        entityIdsByIdentifier
          .get(`${identifier.platform}:${identifier.unique_id}`)
          ?.forEach((entityId) => {
            byEntityId.set(entityId, {
              entity_id: entityId,
              ui: identifier.ui,
              disabled: !!identifier.disabled,
            });
          });
      });
      return [groupAddress, [...byEntityId.values()].sort(compareRelatedEntities)];
    }),
  );
};

/**
 * The entity ids of the KNX entities, disabled ones included.
 *
 * Entities of other integrations that belong to a KNX device are listed too.
 */
export const getKnxEntityIds = async (hass: Pick<HomeAssistant, "callWS">): Promise<string[]> =>
  (await findRelated(hass, "integration", "knx")).entity ?? [];

export interface EntitiesByGroupContextValue {
  groups: EntitiesByGroup;
  /** Registry entries of the KNX entities, disabled ones included. */
  entities: ExtEntityRegistryEntry[];
  /** true until the group addresses and the registry entries are loaded */
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

const contextKey = Symbol("knx-entities-by-group-context");
export const entitiesByGroupContext = createContext<EntitiesByGroupContextValue | null>(contextKey);

/**
 * Lazy context provider for KNX entities-by-group data.
 * Automatically triggers loading when a consumer requests the context.
 *
 * Only the registry entries of the KNX entities are followed, not the whole entity registry.
 */
export class KnxEntitiesByGroupContextProvider {
  private _provider: ContextProvider<typeof entitiesByGroupContext>;

  private _loading = false;

  /** Whether any consumer has requested this context. This will not be unset on unsubscribe. */
  private _requested = false;

  private _hass?: Pick<HomeAssistant, "callWS" | "connection">;

  private _entitiesByGroupIdentifiers: EntitiesByGroupIdentifiers = {};

  private _entities: ExtEntityRegistryEntry[] = [];

  private _groups: EntitiesByGroup = {};

  private _error: string | null = null;

  /** Sorted ids of the entities whose registry entries are followed. */
  private _watchedEntityIds: string[] = [];

  private _registryUnsubscribe?: Promise<UnsubscribeFunc>;

  private _registryConnection?: HomeAssistant["connection"];

  /** Counts the registry subscriptions, to ignore answers of a replaced one. */
  private _registrySubscription = 0;

  /** A load waits for the registry entries of the entities it found. */
  private _registryPending = false;

  private _reload = () => this._load();

  private _host: ReactiveElement;

  constructor(host: ReactiveElement) {
    this._host = host;
    // Listen for context-request BEFORE the ContextProvider to trigger lazy loading.
    host.addEventListener("context-request", this._onContextRequest as EventListener);
    this._provider = new ContextProvider(host, {
      context: entitiesByGroupContext,
      initialValue: null,
    });
    host.addController({
      // back in the document: the entries may have changed meanwhile
      hostConnected: () => {
        if (this._provider.value && !this._registryUnsubscribe && !this._loading) {
          this._load();
        }
      },
      hostDisconnected: () => this._stopWatchingRegistryEntries(),
    });
  }

  /**
   * Update connection info. Call after _initKnx.
   *
   * Loading is deferred until the first consumer requests the context.
   */
  public update(hass: Pick<HomeAssistant, "callWS" | "connection">): void {
    this._hass = hass;
    // Load if a consumer already requested and we haven't loaded yet
    if (this._requested && !this._provider.value && !this._loading) {
      this._load();
    }
  }

  private _onContextRequest = (ev: Event): void => {
    const contextEvent = ev as Event & { context: unknown };
    if (contextEvent.context !== entitiesByGroupContext) return;
    this._requested = true;
    // Trigger lazy loading if not yet loaded
    if (!this._provider.value && !this._loading && this._hass) {
      this._load();
    }
  };

  private _publish(): void {
    this._provider.setValue({
      groups: this._groups,
      entities: this._entities,
      loading: this._loading || this._registryPending,
      error: this._error,
      reload: this._reload,
    });
  }

  /**
   * Follow the registry entries of the given entities.
   *
   * A subscription for the same entities is kept. Another one keeps the entries known so far
   * until its own arrive.
   * @param pending Whether the context is loading until the entries arrived.
   */
  private _watchRegistryEntries(
    connection: HomeAssistant["connection"],
    entityIds: string[],
    pending: boolean,
  ): void {
    const watchedEntityIds = [...new Set(entityIds)].sort();
    if (
      this._registryUnsubscribe &&
      this._registryConnection === connection &&
      watchedEntityIds.join() === this._watchedEntityIds.join()
    ) {
      return;
    }
    this._stopWatchingRegistryEntries();
    this._registryConnection = connection;
    this._watchedEntityIds = watchedEntityIds;
    const subscription = this._registrySubscription;

    // nothing to follow, or the panel was removed while the entities were looked up
    if (!watchedEntityIds.length || !this._host.isConnected) {
      this._registryPending = false;
      this._setEntities([]);
      return;
    }

    this._registryPending = pending;
    let withEntry: string[] = [];
    this._registryUnsubscribe = subscribeEntityRegistryEntries(
      connection,
      { entity_ids: watchedEntityIds },
      (entries) => {
        if (subscription !== this._registrySubscription) {
          return;
        }
        // An entity that lost its entry was removed, or renamed: its new id is not followed yet
        const lostEntry = withEntry.some((entityId) => entries[entityId] === null);
        withEntry = Object.keys(entries).filter((entityId) => entries[entityId] !== null);
        this._registryPending = false;
        this._setEntities(
          Object.values(entries).filter(
            (entry): entry is ExtEntityRegistryEntry => entry?.platform === "knx",
          ),
        );
        this._publish();
        if (lostEntry) {
          this._refreshEntityIds();
        }
      },
    );
  }

  private _stopWatchingRegistryEntries(): void {
    this._registryUnsubscribe?.then((unsubscribe) => unsubscribe());
    this._registryUnsubscribe = undefined;
    this._registrySubscription += 1;
    this._registryPending = false;
  }

  private _setEntities(entities: ExtEntityRegistryEntry[]): void {
    this._entities = entities;
    this._groups = mapEntitiesByGroup(this._entitiesByGroupIdentifiers, entities);
  }

  private async _refreshEntityIds(): Promise<void> {
    const hass = this._hass;
    if (!hass || this._loading) {
      return;
    }
    try {
      const entityIds = await getKnxEntityIds(hass);
      if (!this._loading) {
        this._watchRegistryEntries(hass.connection, entityIds, false);
      }
    } catch (err) {
      logger.error("getKnxEntityIds", err);
    }
  }

  private async _load(): Promise<void> {
    const hass = this._hass;
    if (!hass) return;
    this._loading = true;
    this._error = null;
    this._publish();
    logger.debug("Loading KNX entities by group from backend...");
    try {
      const [entitiesByGroup, entityIds] = await Promise.all([
        getEntitiesByGroup(hass),
        getKnxEntityIds(hass),
      ]);
      logger.debug(`Fetched entities for ${Object.keys(entitiesByGroup).length} group addresses.`);
      this._entitiesByGroupIdentifiers = entitiesByGroup;
      this._watchRegistryEntries(hass.connection, entityIds, true);
      // for a kept subscription: its entries with the new group addresses
      this._groups = mapEntitiesByGroup(entitiesByGroup, this._entities);
    } catch (err) {
      logger.error("Loading KNX entities by group", err);
      this._error = err instanceof Error ? err.message : String(err);
    } finally {
      this._loading = false;
      this._publish();
    }
  }
}
