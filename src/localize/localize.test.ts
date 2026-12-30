import { afterEach, describe, expect, it, vi } from "vitest";

import { createMockHass } from "../../test/helpers/mock-hass";
import { KNXLogger } from "../tools/knx-logger";

import type { KnxLocalizeKey } from "./localize";
import { getKnxLocalize } from "./localize";

describe("getKnxLocalize", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("resolves local keys from the bundled translations", () => {
    const hass = createMockHass({ language: "de" });

    expect(getKnxLocalize(hass)("status_try_again")).toBe("Erneut versuchen");
    expect(hass.localize).not.toHaveBeenCalled();
  });

  it.each([
    "component.knx.config_panel.info.title",
    "ui.common.name",
    "panel.notfound",
    "state.default.unknown",
  ])("passes %s on to Home Assistant's localize", (key) => {
    const hass = createMockHass({ translations: { [key]: "Translated {value}" } });

    expect(getKnxLocalize(hass)(key as KnxLocalizeKey, { value: "1" })).toBe("Translated 1");
    expect(hass.localize).toHaveBeenCalledWith(key, { value: "1" });
  });

  it.each(["component.knx.config_panel.missing", "ui.common.missing", "missing_local_key"])(
    "logs and returns the key %s when no translation exists",
    (key) => {
      const error = vi.spyOn(KNXLogger.prototype, "error").mockImplementation(() => undefined);
      const hass = createMockHass();

      // Cast: missing keys are deliberately not valid keys.
      expect(getKnxLocalize(hass)(key as KnxLocalizeKey)).toBe(key);
      expect(error).toHaveBeenCalledWith(expect.stringContaining(key));
    },
  );
});
