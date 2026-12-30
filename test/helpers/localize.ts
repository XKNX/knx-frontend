import { ContextProvider } from "@lit/context";
import { vi } from "vitest";

import { internationalizationContext } from "@ha/data/context";

/**
 * Provides HA's internationalization context on `host`, for components that take
 * `localize` from context (`consumeKnxLocalize`). Keys render as themselves by default.
 */
export const provideLocalize = (
  host: HTMLElement = document.body,
  localize: (key: string) => string = (key) => key,
) =>
  new ContextProvider(host, {
    context: internationalizationContext,
    initialValue: { localize } as any,
  });

/**
 * Gives `element` a mock as its consumed `localize` (`consumeKnxLocalize`), for tests that
 * check keys and their values, or that render an element without a provider. Keys render as
 * themselves, also the local panel keys - which a provided `localize` renders in English.
 */
export const mockLocalize = (
  element: object,
  localize: (key: string, values?: Record<string, any>) => string = (key) => key,
) => {
  const mock = vi.fn(localize);
  const knxLocalize = Object.assign(mock, { optional: mock });
  // An own accessor: the decorated field would build the panel's localize from a context
  // value, and a provider the element is connected to later must not replace the mock.
  Object.defineProperty(element, "localize", {
    get: () => knxLocalize,
    set: () => undefined,
    configurable: true,
  });
  return mock;
};
