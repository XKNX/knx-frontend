import { ContextProvider } from "@lit/context";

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
