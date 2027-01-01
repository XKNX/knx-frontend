import { ContextProvider } from "@lit/context";
import type {
  EntityStatesListener,
  EntityStatesStore,
  HassEntityState,
} from "home-assistant-js-websocket";

import { entityStatesHubContext } from "@ha/data/context";
import { EntityStatesHub } from "@ha/state/entity-states-hub";

/** Partial state objects by entity ID - `entity_id` and `attributes` are filled in. */
export type MockEntityStates = Record<string, Partial<HassEntityState>>;

/**
 * Provides entity states to the elements in `host`, like `knx-frontend` does in the panel.
 *
 * The states are still loading until `initial` or the first `set()`.
 */
export const provideEntityStates = (host: HTMLElement, initial?: MockEntityStates) => {
  const states = new Map<string, HassEntityState>();
  const listeners = new Set<EntityStatesListener>();
  const store = {
    states,
    ready: false,
    subscribe: (listener: EntityStatesListener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  new ContextProvider(host, {
    context: entityStatesHubContext,
    initialValue: new EntityStatesHub(store as EntityStatesStore),
  });

  /** Replaces all states. Only the given entities exist afterwards. */
  const set = (next: MockEntityStates) => {
    const changed = new Map<string, HassEntityState | undefined>();
    states.forEach((stateObj, entityId) => {
      if (!(entityId in next)) {
        changed.set(entityId, stateObj);
        states.delete(entityId);
      }
    });
    Object.entries(next).forEach(([entityId, stateObj]) => {
      changed.set(entityId, states.get(entityId));
      states.set(entityId, { entity_id: entityId, attributes: {}, ...stateObj } as HassEntityState);
    });
    const replace = !store.ready;
    store.ready = true;
    listeners.forEach((listener) =>
      listener(states, { replace, changed: replace ? new Map() : changed }),
    );
  };

  if (initial) {
    set(initial);
  }
  return { set };
};
