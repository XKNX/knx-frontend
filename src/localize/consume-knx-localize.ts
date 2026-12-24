import { consume } from "@ha/common/decorators/consume";
import { internationalizationContext } from "@ha/data/context";

import type { KnxLocalizeFunc } from "./localize";
import { withMissingKeyReporting } from "./localize";

/**
 * Like HA's `consumeLocalize`, but the consumed `localize` logs missing keys and
 * renders them as the key instead of an empty string. Use `localize.optional`
 * for lookups that are expected to miss.
 *
 * Only KNX components use this; the HA context itself stays untouched, because
 * HA components rely on empty strings for missing keys.
 */
export const consumeKnxLocalize = () =>
  consume({
    context: internationalizationContext,
    subscribe: true,
    transform: (i18n): KnxLocalizeFunc | undefined =>
      i18n ? withMissingKeyReporting(i18n.localize) : undefined,
  });
