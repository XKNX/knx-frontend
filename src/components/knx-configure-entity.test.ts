import { describe, expect, it, vi } from "vitest";

import { KNXConfigureEntity } from "./knx-configure-entity";

vi.mock("./knx-form", () => ({}));

const PREFIX = "component.knx.config_panel.entities.create._.knx";

const setup = () => {
  const translations: Record<string, string> = {
    [`${PREFIX}.sync_state.options.every`]: "Scheduled every",
  };
  const element = new KNXConfigureEntity();
  element.platform = "light" as any;
  element.hass = { localize: (key: string) => translations[key] ?? "" } as any;
  const reported = vi.fn((key: string) => translations[key] ?? key);
  element.knx = { localize: reported } as any;
  const localize = (element as any)._backendLocalizeKnx as (path: string) => string;
  return { localize, reported };
};

describe("knx-configure-entity translations", () => {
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
