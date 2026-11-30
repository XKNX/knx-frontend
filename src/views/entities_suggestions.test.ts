import { describe, expect, it, vi } from "vitest";
import { html, render } from "lit";
import type { HomeAssistant } from "@ha/types";
import type { KnxStickyExpansionPanel } from "../components/knx-sticky-expansion-panel";
import type { KNX } from "../types/knx";
import type { EntitySuggestion, EntitySuggestionsResult, KNXProject } from "../types/websocket";
import { EMPTY_SUGGESTION_FILTER } from "../utils/entity-suggestions";
import { KNXEntitiesSuggestions } from "./entities_suggestions";

const suggestion = (
  id: string,
  source: string,
  groupId: string,
  groupName: string,
): EntitySuggestion => ({
  id,
  source,
  suggested_name: id,
  group_id: groupId,
  group_name: groupName,
  secondary_info: "",
  platform_options: ["switch"],
  suggestions: {
    switch: { knx: {}, matched_group_addresses: [], unmatched: [] },
  } as unknown as EntitySuggestion["suggestions"],
  existing_entity_ids: [],
  metadata: {},
});

/** Renders the suggestions of a result without the websocket request of the task. */
const draw = (result: EntitySuggestionsResult) => {
  const view = new KNXEntitiesSuggestions();
  view.hass = { localize: (key: string) => key, states: {} } as unknown as HomeAssistant;
  view.knx = { localize: (key: string) => key } as unknown as KNX;
  Reflect.set(view, "_suggestionsTask", { value: result });
  const host = view.attachShadow({ mode: "open" });
  const update = () =>
    render(html`${view["_renderSelectionActions"]()}${view["_renderSuggestions"]()}`, host, {
      host: view,
    });
  update();
  return { view, host, update };
};

const RESULT: EntitySuggestionsResult = {
  suggestions: [
    suggestion("fb_1", "fb", "1.1.1", "Actuator"),
    suggestion("fb_2", "fb", "1.1.1", "Actuator"),
    suggestion("fn_1", "fn", "P-2", "Kitchen"),
    suggestion("cfg_1", "cfg", "1.1.1", "Actuator"),
    suggestion("cfg_2", "cfg", "1.1.1", "Actuator"),
  ],
  providers: { fb: { state: "ok" }, fn: { state: "ok" }, cfg: { state: "ok" } },
};

const PROJECT = {
  devices: {
    "1.1.1": {
      name: "Actuator",
      hardware_name: "Switch actuator",
      manufacturer_name: "ACME",
      application: "M-1_A-1",
    },
  },
  locations: {
    House: {
      identifier: "P-1",
      name: "House",
      devices: [],
      spaces: {
        Kitchen: { identifier: "P-2", name: "Kitchen", devices: ["1.1.1"], spaces: {} },
      },
    },
  },
} as unknown as KNXProject;

const panels = (host: ShadowRoot) => [
  ...host.querySelectorAll<KnxStickyExpansionPanel>("knx-sticky-expansion-panel"),
];

const panelOf = (host: ShadowRoot, providerId: string) =>
  host.querySelector<KnxStickyExpansionPanel>(
    `knx-sticky-expansion-panel[data-provider-id="${providerId}"]`,
  )!;

describe("KNXEntitiesSuggestions", () => {
  it("renders an expanded panel per provider with a card per group", () => {
    const { host } = draw(RESULT);
    expect(panels(host).map((panel) => panel.getAttribute("data-provider-id"))).toEqual([
      "fb",
      "fn",
      "cfg",
    ]);
    for (const panel of panels(host)) {
      expect(panel.expanded).toBe(true);
      expect(panel.querySelectorAll("ha-card")).toHaveLength(1);
    }
    expect(panelOf(host, "fb").querySelectorAll(".row")).toHaveLength(2);
  });

  it("titles a device group by address and name, a room by its name only", () => {
    const { host } = draw(RESULT);
    const title = (providerId: string) =>
      panelOf(host, providerId).querySelector(".card-header span")!.textContent!.trim();
    expect(title("fb")).toBe("1.1.1 Actuator");
    expect(title("fn")).toBe("Kitchen");
  });

  it("keeps a provider collapsed across rerenders", () => {
    const { view, host, update } = draw(RESULT);
    const panel = panelOf(host, "fn");
    // the panel toggles itself - the view is disconnected, so set what a click would
    panel.expanded = false;
    // filtering out the provider listed before it rebuilds the list
    Reflect.set(view, "_filter", { ...EMPTY_SUGGESTION_FILTER, source: ["fn", "cfg"] });
    update();
    expect(panels(host).map((item) => item.getAttribute("data-provider-id"))).toEqual([
      "fn",
      "cfg",
    ]);
    expect(panelOf(host, "fn")).toBe(panel);
    expect(panel.expanded).toBe(false);
    expect(panelOf(host, "cfg").expanded).toBe(true);
  });

  it("selects all of a group without touching another provider", () => {
    const { view, host, update } = draw(RESULT);
    const checkbox = panelOf(host, "fb").querySelector<HTMLInputElement>(
      ".card-header ha-checkbox",
    )!;
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    update();
    const selected = (id: string) =>
      view["_rowState"](RESULT.suggestions.find((item) => item.id === id)!).selected;
    expect(selected("fb_1")).toBe(false);
    expect(selected("fb_2")).toBe(false);
    // same group id, other provider
    expect(selected("cfg_1")).toBe(true);
    expect(selected("cfg_2")).toBe(true);
  });

  it("selects and deselects every shown suggestion from the toolbar", () => {
    const { view, host, update } = draw(RESULT);
    const button = (action: string) =>
      host.querySelector<HTMLButtonElement>(`ha-icon-button[data-action="${action}"]`)!;
    const selectAll = () => button("select-all");
    const deselectAll = () => button("deselect-all");
    const selected = (id: string) =>
      view["_rowState"](RESULT.suggestions.find((item) => item.id === id)!).selected;
    // everything starts selected - there is nothing more to select
    expect(selectAll().disabled).toBe(true);
    expect(deselectAll().disabled).toBe(false);

    // a filtered out provider keeps its selection
    Reflect.set(view, "_filter", { ...EMPTY_SUGGESTION_FILTER, source: ["fb", "fn"] });
    update();
    deselectAll().click();
    update();
    expect(selected("fb_1")).toBe(false);
    expect(selected("fb_2")).toBe(false);
    expect(selected("fn_1")).toBe(false);
    expect(selected("cfg_1")).toBe(true);
    expect(selectAll().disabled).toBe(false);
    expect(deselectAll().disabled).toBe(true);

    selectAll().click();
    update();
    expect(selected("fb_1")).toBe(true);
    expect(selected("fb_2")).toBe(true);
    expect(selected("fn_1")).toBe(true);
    expect(selectAll().disabled).toBe(true);
  });

  it("shows only suggestions matching the filters and leaves the others as they are", () => {
    const { view, host, update } = draw(RESULT);
    Reflect.set(view, "_projectData", PROJECT);
    Reflect.set(view, "_filter", { ...EMPTY_SUGGESTION_FILTER, space: ["P-2"] });
    update();
    // the room of the function is the one the device is placed in
    expect(
      [...host.querySelectorAll(".row ha-checkbox")].map((row) =>
        row.getAttribute("data-suggestion-id"),
      ),
    ).toEqual(["fb_1", "fb_2", "fn_1", "cfg_1", "cfg_2"]);
    expect(host.querySelector(".hidden-count")).toBeNull();

    Reflect.set(view, "_filter", { ...EMPTY_SUGGESTION_FILTER, application: ["M-1_A-1"] });
    update();
    expect(panels(host).map((panel) => panel.getAttribute("data-provider-id"))).toEqual([
      "fb",
      "cfg",
    ]);
    expect(host.querySelector(".hidden-count")).not.toBeNull();
    host.querySelector<HTMLButtonElement>('ha-icon-button[data-action="deselect-all"]')!.click();
    expect(view["_rowState"](RESULT.suggestions[0]!).selected).toBe(false);
    expect(view["_rowState"](RESULT.suggestions[2]!).selected).toBe(true);

    Reflect.set(view, "_filter", { ...EMPTY_SUGGESTION_FILTER, platform: ["light"] });
    update();
    expect(panels(host)).toHaveLength(0);
    expect(host.querySelector(".info-card")).not.toBeNull();
  });

  it("offers a filter only if it has options to choose from", () => {
    const { view } = draw(RESULT);
    const keys = () =>
      view["_filterOptions"](RESULT.suggestions, view["_projectData"], "en").map(({ key }) => key);
    expect(keys()).toEqual(["source", "platform"]);
    Reflect.set(view, "_projectData", {
      ...PROJECT,
      devices: {
        ...PROJECT.devices,
        "1.1.2": { ...PROJECT.devices["1.1.1"], application: "M-1_A-2" },
      },
    });
    const result = [...RESULT.suggestions, suggestion("fb_3", "fb", "1.1.2", "Dimmer")];
    const filters = view["_filterOptions"](result, view["_projectData"], "en");
    expect(filters.map(({ key }) => key)).toEqual(["source", "platform", "application"]);
    expect(filters[2]!.options).toEqual([
      { id: "M-1_A-1", count: 4, name: "Switch actuator", secondary: "ACME" },
      { id: "M-1_A-2", count: 1, name: "Switch actuator", secondary: "ACME" },
    ]);
  });

  it("hides the notes about sources and the parser version once a filter is set", () => {
    const { view } = draw(RESULT);
    const host = document.createElement("div");
    const shown = () => {
      render(view["_renderResult"](RESULT), host, { host: view });
      return host.querySelectorAll("ha-alert, .row.provider").length > 0;
    };
    const select = (value: string[]) => {
      const filter = document.createElement("div");
      filter.setAttribute("data-filter", "source");
      filter.addEventListener("selection-changed", (ev) =>
        view["_filterSelectionChanged"](ev as never),
      );
      filter.dispatchEvent(new CustomEvent("selection-changed", { detail: { value } }));
    };
    expect(shown()).toBe(true);

    select(["fb"]);
    expect(shown()).toBe(false);
    expect(host.querySelectorAll("knx-sticky-expansion-panel")).toHaveLength(1);

    // brought back by the user, they stay while the filter changes
    view["_toggleInfo"]();
    expect(shown()).toBe(true);
    select(["fb", "fn"]);
    expect(shown()).toBe(true);

    // clearing the filter doesn't bring them back
    view["_toggleInfo"]();
    view["_clearFilters"]();
    expect(shown()).toBe(false);
  });

  describe("areas", () => {
    const withArea = (id: string, area: EntitySuggestion["suggested_area"]): EntitySuggestion => ({
      ...suggestion(id, "fn", "space", "Room"),
      space_id: `space_${id}`,
      suggested_area: area,
    });
    const AREA_RESULT: EntitySuggestionsResult = {
      suggestions: [
        withArea("new", { name: "Kitchen", floor: "Ground floor", area_id: null }),
        withArea("existing", { name: "Bath", floor: null, area_id: "bath" }),
        withArea("none", null),
        // a backend without suggested areas
        suggestion("old", "fn", "space", "Room"),
      ],
      providers: { fn: { state: "ok" } },
    };

    /** Creates all suggestions - returns the `knx/create_entity` messages by suggestion id. */
    const createAll = async (adjust?: (view: KNXEntitiesSuggestions) => void) => {
      const { view, host } = draw(AREA_RESULT);
      const callWS = vi.fn(async (msg: Record<string, unknown>) => ({
        success: true,
        entity_id: msg.type === "knx/create_entity" ? "switch.x" : null,
      }));
      view.hass = { ...view.hass, callWS } as unknown as HomeAssistant;
      adjust?.(view);
      await view["_createSelected"]();
      const sent = callWS.mock.calls.map(([msg]) => msg);
      return {
        host,
        validated: sent.filter((msg) => msg.type === "knx/validate_entity"),
        created: Object.fromEntries(
          sent
            .filter((msg) => msg.type === "knx/create_entity")
            .map((msg, index) => [AREA_RESULT.suggestions[index].id, msg]),
        ),
      };
    };

    it("shows an area picker only if the backend suggests areas", () => {
      const { host } = draw(AREA_RESULT);
      expect(host.querySelectorAll("ha-area-picker")).toHaveLength(3);
      // only the area to create can be removed - next to "open in editor" of every row
      const buttons = (id: string) =>
        host.querySelectorAll(`ha-icon-button[data-suggestion-id='${id}']`).length;
      expect(buttons("new")).toBe(2);
      expect(buttons("existing")).toBe(1);
    });

    it("creates entities in their suggested area", async () => {
      const { created, validated } = await createAll();
      expect(created.new.registry).toEqual({ area_from_space: "space_new" });
      expect(created.existing.registry).toEqual({ area_id: "bath" });
      expect(created.none.registry).toBeUndefined();
      expect(created.old.registry).toBeUndefined();
      // validated with the same registry options - they are checked before anything is created
      expect(validated.map((msg) => msg.registry)).toEqual(
        Object.values(created).map((msg) => msg.registry),
      );
    });

    it("shows the area to create in the field and brings back a removed suggestion", () => {
      const { view, host, update } = draw(AREA_RESULT);
      const [newArea, existing] = AREA_RESULT.suggestions;
      const picker = (id: string) =>
        host.querySelector<HTMLElement & { label?: string; value?: string }>(
          `ha-area-picker[data-suggestion-id='${id}']`,
        )!;
      const button = () =>
        host.querySelector<HTMLElement>("ha-icon-button[data-suggestion-id='new']")!;
      const area = (item: EntitySuggestion) => view["_registry"](item, view["_rowState"](item));

      // the localize stub returns the key - the name is a placeholder of it
      expect(picker("new").label).toBe("suggestions_new_area");
      expect(button().hasAttribute("data-undo")).toBe(false);
      button().click();
      update();
      expect(area(newArea)).toBeUndefined();
      expect(picker("new").label).toBeUndefined();
      expect(button().hasAttribute("data-undo")).toBe(true);
      button().click();
      update();
      expect(area(newArea)).toEqual({ area_from_space: "space_new" });

      // an existing area replaced by another one can be brought back too
      view["_updateRowState"](existing, { areaId: "office" });
      update();
      host
        .querySelector<HTMLElement>("ha-icon-button[data-suggestion-id='existing'][data-undo]")!
        .click();
      expect(area(existing)).toEqual({ area_id: "bath" });
    });

    it("names an area to create - in full with its floor on hover", () => {
      const { view, host, update } = draw({
        suggestions: [
          withArea("floor", { name: "Kitchen", floor: "Ground floor", area_id: null }),
          withArea("prefixed", {
            name: "Ground floor / Hall",
            floor: "Ground floor",
            area_id: null,
          }),
          withArea("no_floor", { name: "Garden", floor: null, area_id: null }),
        ],
        providers: { fn: { state: "ok" } },
      });
      view.knx = {
        localize: (key: string, args?: { name?: string; area?: string }) =>
          args?.area ? `${args.area} (new)` : (args?.name ?? key),
      } as unknown as KNX;
      update();
      const picker = (id: string) =>
        host.querySelector<HTMLElement & { label?: string }>(
          `ha-area-picker[data-suggestion-id='${id}']`,
        )!;
      expect(picker("floor").label).toBe("Kitchen (new)");
      // the floor only once
      expect(picker("floor").title).toBe("Kitchen (Ground floor)");
      expect(picker("prefixed").title).toBe("Ground floor / Hall");
      expect(picker("no_floor").title).toBe("Garden");
    });

    it("creates entities in the area picked - or none", async () => {
      const { created } = await createAll((view) => {
        const [newArea, existing] = AREA_RESULT.suggestions;
        view["_updateRowState"](newArea, { areaId: null });
        view["_updateRowState"](existing, { areaId: "office" });
      });
      expect(created.new.registry).toBeUndefined();
      expect(created.existing.registry).toEqual({ area_id: "office" });
    });
  });
});
