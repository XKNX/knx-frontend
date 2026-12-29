import { consume } from "@ha/common/decorators/consume";
import { internationalizationContext } from "@ha/data/context";

import type { KnxLocalizeFunc } from "./localize";
import { getKnxLocalize } from "./localize";

/**
 * Like HA's `consumeLocalize`, but the consumed `localize` is the one of the panel: it
 * also resolves the local panel keys, and it logs missing keys and renders them as the
 * key instead of an empty string. Use `localize.optional` for lookups that are expected
 * to miss.
 *
 * Only KNX components use this; the HA context itself stays untouched, because
 * HA components rely on empty strings for missing keys.
 */
export const consumeKnxLocalize = () =>
  consume({
    context: internationalizationContext,
    subscribe: true,
    transform: (i18n): KnxLocalizeFunc | undefined => (i18n ? getKnxLocalize(i18n) : undefined),
  });
