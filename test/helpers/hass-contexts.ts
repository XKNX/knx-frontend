import { ContextProvider } from "@lit/context";
import type { LitElement } from "lit";

import {
  apiContext,
  areasContext,
  configContext,
  connectionContext,
  devicesContext,
  entitiesContext,
  floorsContext,
  formattersContext,
  internationalizationContext,
  registriesContext,
  uiContext,
} from "@ha/data/context";
import type { HomeAssistant } from "@ha/types";

/**
 * Provides the Home Assistant contexts to the elements in `host`, like `knx-frontend` does in
 * the panel. Each grouped context gets `hass` as its value, so a mock only needs the members
 * read. The registry contexts get `hass.entities`, `hass.devices`, `hass.areas` and `hass.floors`
 * - `undefined` for a mock without them, like before the context answers.
 */
export const provideHassContexts = (host: HTMLElement, hass: Partial<HomeAssistant>) => {
  const initialValue = hass as HomeAssistant;
  const providers = [
    new ContextProvider(host, { context: internationalizationContext, initialValue }),
    new ContextProvider(host, { context: apiContext, initialValue }),
    new ContextProvider(host, { context: connectionContext, initialValue }),
    new ContextProvider(host, { context: configContext, initialValue }),
    new ContextProvider(host, { context: uiContext, initialValue }),
    new ContextProvider(host, { context: formattersContext, initialValue }),
    new ContextProvider(host, { context: registriesContext, initialValue }),
  ];
  const registries = {
    entities: new ContextProvider(host, {
      context: entitiesContext,
      initialValue: initialValue.entities,
    }),
    devices: new ContextProvider(host, {
      context: devicesContext,
      initialValue: initialValue.devices,
    }),
    areas: new ContextProvider(host, { context: areasContext, initialValue: initialValue.areas }),
    floors: new ContextProvider(host, {
      context: floorsContext,
      initialValue: initialValue.floors,
    }),
  };
  return {
    set: (next: Partial<HomeAssistant>) => {
      providers.forEach((provider) => provider.setValue(next as HomeAssistant));
      // like Home Assistant: consumers are only told about a registry that was replaced
      registries.entities.setValue(next.entities!);
      registries.devices.setValue(next.devices!);
      registries.areas.setValue(next.areas!);
      registries.floors.setValue(next.floors!);
    },
  };
};

/**
 * Connects `element` below a provider of the Home Assistant contexts, for tests that call its
 * render methods themselves: it gets the context values, but never updates on its own.
 *
 * Clear `document.body` after the test.
 */
export const connectToHassContexts = (element: LitElement, hass: Partial<HomeAssistant>) => {
  const host = document.createElement("div");
  const contexts = provideHassContexts(host, hass);
  Reflect.set(element, "enableUpdating", () => undefined);
  host.append(element);
  document.body.append(host);
  return contexts;
};
