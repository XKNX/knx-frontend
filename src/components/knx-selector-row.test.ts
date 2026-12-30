import { afterEach, describe, expect, it, vi } from "vitest";

import type { KnxHaSelector } from "../types/schema";

import { KnxSelectorRow } from "./knx-selector-row";
import { provideLocalize } from "../../test/helpers/localize";

// the selectors themselves are not under test - keep them plain elements
vi.mock("@ha/components/ha-selector/ha-selector", () => ({}));
vi.mock("@ha/components/ha-checkbox", () => ({}));
vi.mock("@ha/components/ha-switch", () => ({}));

// components under test take `localize` from context
provideLocalize();

const mount = async (selector: KnxHaSelector, value?: unknown) => {
  const row = new KnxSelectorRow();
  row.key = selector.name;
  row.selector = selector;
  row.value = value;
  document.body.appendChild(row);
  await row.updateComplete;
  const changes: unknown[] = [];
  row.addEventListener("value-changed", (ev) => changes.push((ev as CustomEvent).detail.value));
  const optionalSwitch = row.shadowRoot!.querySelector(".optional-switch");
  const haSelector = row.shadowRoot!.querySelector<HTMLElement>(
    "ha-selector:not(.optional-switch)",
  );
  const change = (newValue: unknown) =>
    haSelector!.dispatchEvent(new CustomEvent("value-changed", { detail: { value: newValue } }));
  return { optionalSwitch, haSelector: haSelector as any, change, changes };
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("KnxSelectorRow optional selectors", () => {
  it.each([
    { area: {} },
    { device_class: { domain: "switch" } },
    { state_class: {} },
    { unit_of_measurement: {} },
  ] as KnxHaSelector["selector"][])(
    "shows an optional picker without a switch - emptying it removes the value: %o",
    async (selector) => {
      const { optionalSwitch, haSelector, change, changes } = await mount({
        type: "ha_selector",
        name: "field",
        required: false,
        selector,
      });
      expect(optionalSwitch).toBeNull();
      expect(haSelector).not.toBeNull();
      expect(haSelector.required).toBe(false);

      change("value");
      change(undefined);
      change("");
      expect(changes).toEqual(["value", undefined, undefined]);
    },
  );

  it("keeps the switch of other optional selectors", async () => {
    const { optionalSwitch, haSelector } = await mount({
      type: "ha_selector",
      name: "field",
      required: false,
      selector: { number: { min: 0, max: 10 } },
    });
    expect(optionalSwitch).not.toBeNull();
    // hidden until enabled
    expect(haSelector).toBeNull();
  });

  it("shows a required picker as required and without a switch", async () => {
    const { optionalSwitch, haSelector } = await mount({
      type: "ha_selector",
      name: "field",
      required: true,
      selector: { area: {} },
    });
    expect(optionalSwitch).toBeNull();
    expect(haSelector.required).toBe(true);
  });
});
