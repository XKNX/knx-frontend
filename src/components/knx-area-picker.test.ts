import { afterEach, describe, expect, it, vi } from "vitest";
import type { HomeAssistant } from "@ha/types";
import { connectToHassContexts } from "../../test/helpers/hass-contexts";
import type { KNX } from "../types/knx";
import { KnxAreaPicker } from "./knx-area-picker";

const AREAS = {
  bath: { area_id: "bath", name: "Bath", floor_id: null, aliases: [], labels: [], icon: null },
} as unknown as HomeAssistant["areas"];

/** A picker that gets the registries from contexts, like in the panel. */
const connectedPicker = () => {
  const element = new KnxAreaPicker();
  const contexts = connectToHassContexts(element, { areas: AREAS, floors: {} });
  element.knx = {
    localize: (key: string, args?: { floor?: string }) =>
      args?.floor ? `New · ${args.floor}` : key,
  } as unknown as KNX;
  element.projectAreas = [
    { space_id: "room_bath", name: "Bath", floor: null, area_id: "bath" },
    { space_id: "room_kitchen", name: "Kitchen", floor: "Ground floor", area_id: null },
  ];
  return { element, contexts };
};

const picker = () => connectedPicker().element;

describe("knx-area-picker", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("lists Home Assistant areas and the areas of the building structure to create", () => {
    const items = picker()["_getItems"]();
    expect(items.map(({ id, primary, secondary }) => ({ id, primary, secondary }))).toEqual([
      expect.objectContaining({ id: "bath", primary: "Bath" }),
      // an existing one only once - as Home Assistant area
      { id: "knx_space:room_kitchen", primary: "Kitchen", secondary: "New · Ground floor" },
    ]);
  });

  it("shows a space whose area exists by now as that area", () => {
    const element = picker();
    const value = (area_from_space: string) =>
      element["_pickerValue"]({ area_from_space }, element.projectAreas);
    expect(value("room_kitchen")).toBe("knx_space:room_kitchen");
    expect(value("room_bath")).toBe("bath");
  });

  it("shows a space whose area Home Assistant doesn't list yet as the area to create", () => {
    const element = picker();
    element.projectAreas = [
      { space_id: "room_office", name: "Office", floor: null, area_id: "office" },
    ];
    // eg. reloaded right after creating suggestions, before the area registry is updated
    expect(element["_pickerValue"]({ area_from_space: "room_office" }, element.projectAreas)).toBe(
      "knx_space:room_office",
    );
    expect(element["_getItems"]().map(({ id }) => id)).toContain("knx_space:room_office");
    expect(element["_pickerValue"]({ area_id: "office" }, element.projectAreas)).toBe("office");
  });

  it("picks an area created in the dialog once Home Assistant lists it", () => {
    const { element, contexts } = connectedPicker();
    const changed = vi.fn();
    element.addEventListener("value-changed", (ev) => changed((ev as CustomEvent).detail.value));
    Reflect.set(element, "_pendingAreaId", "office");
    element["willUpdate"](new Map([["_areas", undefined]]));
    expect(changed).not.toHaveBeenCalled();

    contexts.set({
      areas: { ...AREAS, office: { ...AREAS.bath, area_id: "office", name: "Office" } },
      floors: {},
    } as unknown as HomeAssistant);
    element["willUpdate"](new Map([["_areas", AREAS]]));
    expect(changed).toHaveBeenCalledWith({ area_id: "office" });
    // listed by now as well
    expect(element["_getItems"]().map(({ id }) => id)).toContain("office");
  });

  it("tells the registry options of the area picked", () => {
    const element = picker();
    const changed = vi.fn();
    element.addEventListener("value-changed", (ev) => changed((ev as CustomEvent).detail.value));
    const pick = (value?: string) =>
      element["_valueChanged"](new CustomEvent("value-changed", { detail: { value } }) as never);

    pick("knx_space:room_kitchen");
    pick("bath");
    pick(undefined);
    expect(changed.mock.calls.map(([value]) => value)).toEqual([
      { area_from_space: "room_kitchen" },
      { area_id: "bath" },
      undefined,
    ]);
  });
});
