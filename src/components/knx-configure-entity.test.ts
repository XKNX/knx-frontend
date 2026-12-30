import { afterEach, describe, expect, it, vi } from "vitest";

import { KNXLogger } from "../tools/knx-logger";

import { KNXConfigureEntity } from "./knx-configure-entity";

vi.mock("./knx-form", () => ({}));

const PREFIX = "component.knx.config_panel.entities.create._.knx";

const setup = () => {
  const translations: Record<string, string> = {
    [`${PREFIX}.sync_state.options.every`]: "Scheduled every",
  };
  const element = new KNXConfigureEntity();
  element.platform = "light" as any;
  // The consumed field builds the panel's localize from the context value: it reports a
  // missing key, other than Home Assistant's.
  Reflect.set(element, "localize", { localize: (key: string) => translations[key] ?? "" });
  const reported = vi.spyOn(KNXLogger.prototype, "error").mockImplementation(() => undefined);
  const localize = (element as any)._backendLocalizeKnx as (path: string) => string;
  return { localize, reported };
};

describe("knx-configure-entity translations", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("finds option labels", () => {
    expect(setup().localize("sync_state.options.every")).toBe("Scheduled every");
  });

  it.each(["sync_state.options_description.every", "ga_switch.description"])(
    "leaves a missing %s empty without reporting it",
    (path) => {
      const { localize, reported } = setup();
      expect(localize(path)).toBe("");
      expect(reported).not.toHaveBeenCalled();
    },
  );

  it("reports other missing keys", () => {
    const { localize, reported } = setup();
    expect(localize("ga_switch.label")).toBe(`${PREFIX}.ga_switch.label`);
    expect(reported).toHaveBeenCalledOnce();
  });
});
