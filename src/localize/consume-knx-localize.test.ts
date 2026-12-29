import { afterEach, describe, expect, it, vi } from "vitest";
import { LitElement } from "lit";

import { KNXLogger } from "../tools/knx-logger";

import { consumeKnxLocalize } from "./consume-knx-localize";
import type { KnxLocalizeFunc } from "./localize";

class TestElement extends LitElement {
  @consumeKnxLocalize()
  public localize?: KnxLocalizeFunc;
}
customElements.define("knx-test-consume-localize", TestElement);

declare global {
  interface HTMLElementTagNameMap {
    "knx-test-consume-localize": TestElement;
  }
}

const translations: Record<string, string> = { "ui.common.name": "Name" };
const haLocalize = vi.fn((key: string) => translations[key] ?? "");

const createElement = (language?: string, localize = haLocalize) => {
  const element = new TestElement();
  // The context delivers the internationalization object; the decorator wraps its `localize`.
  Reflect.set(element, "localize", { localize, language });
  return element;
};

describe("consumeKnxLocalize", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("resolves keys through the context localize", () => {
    expect(createElement().localize!("ui.common.name")).toBe("Name");
  });

  it("resolves local panel keys in the language of the context", () => {
    haLocalize.mockClear();

    expect(createElement("de").localize!("status_try_again")).toBe("Erneut versuchen");
    expect(createElement("en").localize!("status_try_again")).toBe("Try again");
    // a language without local translations falls back to English
    expect(createElement("fr").localize!("status_try_again")).toBe("Try again");
    expect(haLocalize).not.toHaveBeenCalled();
  });

  it("hands out the same function until localize or the language changes", () => {
    const consumed = createElement("de").localize;

    // consumers are not rerendered for other changes of the context
    expect(createElement("de").localize).toBe(consumed);
    expect(createElement("en").localize).not.toBe(consumed);
    // newly loaded translations come with a new `localize` of Home Assistant
    expect(createElement("de", vi.fn(haLocalize)).localize).not.toBe(consumed);
  });

  it("logs and returns the key when a translation is missing", () => {
    const error = vi.spyOn(KNXLogger.prototype, "error").mockImplementation(() => undefined);

    expect(createElement().localize!("ui.components.selectors.file.missing")).toBe(
      "ui.components.selectors.file.missing",
    );
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining("ui.components.selectors.file.missing"),
    );
  });

  it("returns an empty string without logging for optional lookups", () => {
    const error = vi.spyOn(KNXLogger.prototype, "error").mockImplementation(() => undefined);

    expect(createElement().localize!.optional("component.knx.config_panel.dpt.options.1_001")).toBe(
      "",
    );
    expect(error).not.toHaveBeenCalled();
  });
});
