import { createContext, ContextProvider } from "@lit/context";
import type { ReactiveElement } from "lit";
import type { UnsubscribeFunc } from "home-assistant-js-websocket";

import { subscribeEntityRegistryEntries } from "@ha/data/entity/entity_registry";
import type { ExtEntityRegistryEntry } from "@ha/data/entity/entity_registry";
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
 * The entities of each group address, as the backend reports them.
 *
 * An entity without an entity registry entry has no entity id and is dropped.
 */
export const mapEntitiesByGroup = (entitiesByGroup: EntitiesByGroupIdentifiers): EntitiesByGroup =>
  Object.fromEntries(
    Object.entries(entitiesByGroup).map(([groupAddress, identifiers]) => [
      groupAddress,
      identifiers
        .flatMap(({ entity_id, ui, disabled }) =>
          entity_id ? [{ entity_id, ui, disabled: !!disabled }] : [],
        )
        .sort(compareRelatedEntities),
    ]),
  );

const getEntityIds = (groups: EntitiesByGroup): string[] =>
  Object.values(groups).flatMap((entities) => entities.map((entity) => entity.entity_id));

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
      this._entities = [];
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
        // An entity that lost its entry was removed, or renamed: the backend knows its new id
        const lostEntry = withEntry.some((entityId) => entries[entityId] === null);
        withEntry = Object.keys(entries).filter((entityId) => entries[entityId] !== null);
        this._registryPending = false;
        this._entities = Object.values(entries).filter((entry) => entry !== null);
        this._publish();
        if (lostEntry) {
          this._load(true);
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

  /**
   * @param silent Whether to load without the context showing as loading: the entities
   *   known so far stay until the new ones arrived.
   */
  private async _load(silent = false): Promise<void> {
    const hass = this._hass;
    if (!hass || (silent && this._loading)) return;
    if (!silent) {
      this._loading = true;
      this._error = null;
      this._publish();
    }
    logger.debug("Loading KNX entities by group from backend...");
    try {
      const entitiesByGroup = await getEntitiesByGroup(hass);
      logger.debug(`Fetched entities for ${Object.keys(entitiesByGroup).length} group addresses.`);
      this._groups = mapEntitiesByGroup(entitiesByGroup);
      this._watchRegistryEntries(hass.connection, getEntityIds(this._groups), !silent);
    } catch (err) {
      logger.error("getEntitiesByGroup", err);
      if (!silent) {
        this._error = err instanceof Error ? err.message : String(err);
      }
    } finally {
      if (!silent) {
        this._loading = false;
      }
      this._publish();
    }
  }
}
