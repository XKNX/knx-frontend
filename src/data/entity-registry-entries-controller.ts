import type { ReactiveControllerHost } from "lit";

import { ConnectionSubscriptionController } from "@ha/data/connection-subscription-controller";
import { subscribeEntityRegistryEntries } from "@ha/data/entity/entity_registry";
import type { ExtEntityRegistryEntry } from "@ha/data/entity/entity_registry";

/** Registry entries by entity id: null for an entity without one. */
export type EntityRegistryEntries = Record<string, ExtEntityRegistryEntry | null>;

/**
 * Follows the registry entries of some entities while the host is connected, without loading
 * the whole entity registry. The host is updated when they change.
 */
export class EntityRegistryEntriesController {
  /**
   * The entries of the entities asked for. An entity is not included until Home Assistant
   * answered for it; the entries of the entities asked for before are kept until then.
   */
  public entries: EntityRegistryEntries = {};

  private _subscription = 0;

  /**
   * @param getEntityIds The entities to follow; read after each update of the host.
   */
  constructor(host: ReactiveControllerHost & HTMLElement, getEntityIds: () => string[]) {
    new ConnectionSubscriptionController(host, {
      enabled: () => getEntityIds().length > 0,
      key: () => getEntityIds().join(),
      // the connection belongs to the parent window, so do its promises: they fail the
      // controller's `instanceof Promise` check. `async` wraps them in a promise of this window.
      subscribe: async (connection) => {
        this._subscription += 1;
        const subscription = this._subscription;
        return subscribeEntityRegistryEntries(
          connection,
          { entity_ids: getEntityIds() },
          (entries) => {
            if (subscription !== this._subscription) {
              return;
            }
            this.entries = entries;
            host.requestUpdate();
          },
        );
      },
    });
  }
}
