import { describe, expect, it } from "vitest";
import type { HomeAssistant } from "@ha/types";
import type { HaSvgIcon } from "@ha/components/ha-svg-icon";
import { getPlatformStyle } from "../utils/common";
import "./knx-platform-select";
import type { KnxPlatformSelect } from "./knx-platform-select";

const draw = async () => {
  const select = document.createElement("knx-platform-select") as KnxPlatformSelect;
  select.hass = { localize: () => "" } as unknown as HomeAssistant;
  select.platforms = ["switch", "light"];
  select.value = "switch";
  document.body.append(select);
  await select.updateComplete;
  return select;
};

const iconPath = (parent: Element) => parent.querySelector<HaSvgIcon>("ha-svg-icon")!.path;

describe("knx-platform-select", () => {
  it("shows the icon of each platform and of the selected one", async () => {
    const select = await draw();
    const root = select.shadowRoot!;
    const field = () => root.querySelector("ha-picker-field")!;
    expect(
      [...root.querySelectorAll("ha-dropdown-item")].map((item) => [item.value, iconPath(item)]),
    ).toEqual([
      ["switch", getPlatformStyle("switch").iconPath],
      ["light", getPlatformStyle("light").iconPath],
    ]);
    expect(field().value).toBe("switch");
    expect(iconPath(field())).toBe(getPlatformStyle("switch").iconPath);
    expect(field().querySelector("ha-svg-icon")!.slot).toBe("start");

    select.value = "light";
    await select.updateComplete;
    expect(iconPath(field())).toBe(getPlatformStyle("light").iconPath);
  });

  it("fires the platform chosen, not the one already selected", async () => {
    const select = await draw();
    const fired: unknown[] = [];
    select.addEventListener("selected", (ev) => fired.push((ev as CustomEvent).detail.value));
    const choose = (value: string) =>
      select
        .shadowRoot!.querySelector("ha-dropdown")!
        .dispatchEvent(new CustomEvent("wa-select", { detail: { item: { value } } }));
    choose("switch");
    choose("light");
    expect(fired).toEqual(["light"]);
  });

  it("has no menu while disabled", async () => {
    const select = await draw();
    select.disabled = true;
    await select.updateComplete;
    expect(select.shadowRoot!.querySelector("ha-dropdown")).toBeNull();
    expect(select.shadowRoot!.querySelector("ha-picker-field")!.disabled).toBe(true);
  });
});
