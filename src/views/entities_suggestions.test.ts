import { afterEach, describe, expect, it, vi } from "vitest";
import { html, render } from "lit";
import type { HaSelect, HaSelectOption } from "@ha/components/ha-select";
import type { HomeAssistant } from "@ha/types";
import { provideHassContexts } from "../../test/helpers/hass-contexts";
import type { KnxStickyExpansionPanel } from "../components/knx-sticky-expansion-panel";
import type { KNX } from "../types/knx";
import type {
  EntitySuggestion,
  EntitySuggestionsResult,
  KNXProject,
  ProjectArea,
} from "../types/websocket";
import { getPlatformStyle } from "../utils/common";
import { EMPTY_SUGGESTION_FILTER } from "../utils/entity-suggestions";
import { KNXEntitiesSuggestions } from "./entities_suggestions";
import { mockLocalize } from "../../test/helpers/localize";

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

afterEach(() => {
  document.body.replaceChildren();
});

/** Renders the suggestions of a result without the websocket request of the task. */
const draw = (result: EntitySuggestionsResult) => {
  const view = new KNXEntitiesSuggestions();
  mockLocalize(view);
  view.knx = {} as unknown as KNX;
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

  it("shows the template entity of the platform selected in the row", () => {
    const platformSuggestion = { knx: {}, matched_group_addresses: [], unmatched: [] };
    const multiPlatform = {
      ...suggestion("cfg_1.0.10_Channel B", "cfg", "1.0.10", "Actuator"),
      platform_options: ["switch", "light"],
      suggestions: { switch: platformSuggestion, light: platformSuggestion },
      metadata: { template_entity_ids: { switch: "switch.socket", light: "light.ceiling" } },
    } as unknown as EntitySuggestion;
    const partial = {
      ...multiPlatform,
      id: "cfg_1.0.10_Channel C",
      metadata: { template_entity_ids: { switch: null } },
    };
    const { view, host, update } = draw({
      suggestions: [
        multiPlatform,
        partial,
        // a backend not sending the map
        suggestion("cfg_1.0.10_Channel D", "cfg", "1.0.10", "Actuator"),
      ],
      providers: { cfg: { state: "ok" } },
    });
    // the states of these entities are followed - of the others, only the ID is known
    expect(view["_templateEntityIds"]).toEqual(["switch.socket", "light.ceiling"]);
    Reflect.set(view, "_templateEntityStates", {
      "light.ceiling": { attributes: { friendly_name: "Ceiling" } },
    });
    update();
    const templateInfos = () =>
      [...host.querySelectorAll(".row")].map(
        (row) => row.querySelector(".template-entity")?.textContent ?? null,
      );
    // the view localizes to the key - the row has the line or it doesn't
    expect(templateInfos()).toEqual(["suggestions_template_entity", null, null]);
    const localized: (string | undefined)[] = [];
    mockLocalize(view, (key, values) => {
      if (key === "suggestions_template_entity") localized.push(values?.entity);
      return key;
    });
    update();
    expect(localized).toEqual(["switch.socket"]);

    const selectPlatform = (id: string, value: string) => {
      host
        .querySelector(`ha-select[data-suggestion-id="${id}"]`)!
        .dispatchEvent(new CustomEvent("selected", { detail: { value } }));
      localized.length = 0;
      update();
    };
    expect(
      host.querySelector<HaSelect>(`ha-select[data-suggestion-id="${multiPlatform.id}"]`)!.options,
    ).toEqual([
      {
        value: "switch",
        label: "component.switch.title",
        iconPath: getPlatformStyle("switch").iconPath,
        disabled: false,
      },
      {
        value: "light",
        label: "component.light.title",
        iconPath: getPlatformStyle("light").iconPath,
        disabled: false,
      },
    ]);
    selectPlatform(multiPlatform.id, "light");
    expect(templateInfos()).toEqual(["suggestions_template_entity", null, null]);
    expect(localized).toEqual(["Ceiling"]);
    // no template for the platform switched to
    selectPlatform(partial.id, "light");
    expect(templateInfos()).toEqual(["suggestions_template_entity", null, null]);
    expect(localized).toEqual(["Ceiling"]);
  });

  it("offers only the platforms of a row the platform filter includes", () => {
    const platformSuggestion = { knx: {}, matched_group_addresses: [], unmatched: [] };
    const multiPlatform = {
      ...suggestion("cfg_1", "cfg", "1.1.1", "Actuator"),
      platform_options: ["light", "switch", "fan"],
      suggestions: {
        light: platformSuggestion,
        switch: platformSuggestion,
        fan: platformSuggestion,
      },
      metadata: { template_entity_ids: { light: "light.ceiling", switch: null, fan: null } },
    } as unknown as EntitySuggestion;
    const { view, host, update } = draw({
      suggestions: [multiPlatform],
      providers: { cfg: { state: "ok" } },
    });
    const filterPlatforms = (platform: string[]) => {
      Reflect.set(view, "_filter", { ...EMPTY_SUGGESTION_FILTER, platform });
      update();
    };
    const select = () => host.querySelector<HaSelect>(".row ha-select");
    // every platform is listed - the ones filtered out are disabled
    const offered = () =>
      (select()!.options as HaSelectOption[])
        .filter((option) => !option.disabled)
        .map((option) => option.value);
    const platform = () => view["_rowState"](multiPlatform).platform;
    const templateInfo = () => host.querySelector(".row .template-entity");
    expect(offered()).toEqual(["light", "switch", "fan"]);
    expect(platform()).toBe("light");
    expect(templateInfo()).not.toBeNull();

    // the default platform is filtered out - the first one included takes over
    filterPlatforms(["fan", "switch"]);
    expect(offered()).toEqual(["switch", "fan"]);
    expect(platform()).toBe("switch");
    expect(select()!.value).toBe("switch");
    expect(templateInfo()).toBeNull();
    expect(view["_entityData"](multiPlatform, view["_rowState"](multiPlatform)).knx).toBe(
      platformSuggestion.knx,
    );

    filterPlatforms(["fan"]);
    expect(select()!.options).toHaveLength(3);
    expect(offered()).toEqual(["fan"]);
    expect(platform()).toBe("fan");
    // selecting the row doesn't make the platform shown the choice of the user
    const checkbox = host.querySelector<HTMLInputElement>(".row ha-checkbox")!;
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event("change"));

    filterPlatforms([]);
    expect(offered()).toEqual(["light", "switch", "fan"]);
    expect(platform()).toBe("light");
    expect(view["_rowState"](multiPlatform).selected).toBe(false);

    // a platform chosen stays while the filter includes it
    select()!.dispatchEvent(new CustomEvent("selected", { detail: { value: "fan" } }));
    filterPlatforms(["fan", "switch"]);
    expect(platform()).toBe("fan");
    filterPlatforms(["switch"]);
    expect(platform()).toBe("switch");
    filterPlatforms([]);
    expect(platform()).toBe("fan");
  });

  describe("group address tooltip", () => {
    const drawChips = () => {
      const { view, host } = draw({
        suggestions: [
          {
            ...suggestion("fb_1", "fb", "1.1.1", "Actuator"),
            suggestions: {
              switch: {
                knx: {},
                matched_group_addresses: [
                  { address: "1/1/1", name: "Switch" },
                  { address: "1/1/2", name: "State" },
                ],
                unmatched: [],
              },
            } as unknown as EntitySuggestion["suggestions"],
          },
        ],
        providers: { fb: { state: "ok" } },
      });
      const chips = [...host.querySelectorAll<HTMLElement>(".ga-chip")];
      return {
        view,
        chips,
        shownFor: () => view["_gaTooltipSlot"].chip,
        hoverShownFor: () => view["_gaHoverTooltipSlot"].chip,
      };
    };
    let now = 0;
    const fire = (chip: HTMLElement, type: string, pointerType: string, after = 10) => {
      now += after;
      const ev = new MouseEvent(type);
      Object.defineProperties(ev, {
        pointerType: { value: pointerType },
        timeStamp: { value: now },
      });
      chip.dispatchEvent(ev);
    };
    /** A tap as iOS reports it - its emulated events claim to come from a mouse. */
    const tapIos = (chip: HTMLElement) => {
      fire(chip, "pointerenter", "touch", 2000);
      fire(chip, "pointerdown", "touch");
      fire(chip, "pointerup", "touch");
      fire(chip, "pointerleave", "touch");
      fire(chip, "pointerenter", "mouse");
      fire(chip, "click", "mouse");
      fire(chip, "pointerleave", "mouse");
    };
    /** A tap as specified - the click has the pointer type of the touch. */
    const tap = (chip: HTMLElement) => {
      fire(chip, "pointerenter", "touch", 2000);
      fire(chip, "pointerdown", "touch");
      fire(chip, "pointerup", "touch");
      fire(chip, "click", "touch");
      fire(chip, "pointerleave", "touch");
    };

    it.each([
      ["iOS", tapIos],
      ["specified", tap],
    ])("toggles on a tap - %s", (_name, tapChip) => {
      const { view, chips, shownFor } = drawChips();
      expect(shownFor()).toBeUndefined();
      tapChip(chips[0]!);
      expect(shownFor()).toBe(chips[0]);
      // the tap on another chip starts outside of the pinned one
      view["_gaTooltipOutsidePointerDown"](new MouseEvent("pointerdown") as PointerEvent);
      tapChip(chips[1]!);
      expect(shownFor()).toBe(chips[1]);
      tapChip(chips[1]!);
      expect(shownFor()).toBeUndefined();
    });

    it("shows while a mouse hovers", () => {
      const { chips, shownFor } = drawChips();
      fire(chips[0]!, "pointerenter", "mouse");
      expect(shownFor()).toBe(chips[0]);
      fire(chips[0]!, "pointerleave", "mouse");
      expect(shownFor()).toBeUndefined();
    });

    it("stays after a click of a mouse until a click elsewhere", () => {
      const { view, chips, shownFor, hoverShownFor } = drawChips();
      fire(chips[0]!, "pointerenter", "mouse");
      fire(chips[0]!, "click", "mouse");
      fire(chips[0]!, "pointerleave", "mouse");
      expect(shownFor()).toBe(chips[0]);
      // hovering another chip doesn't take it over - it gets a tooltip of its own
      fire(chips[1]!, "pointerenter", "mouse");
      expect(shownFor()).toBe(chips[0]);
      expect(hoverShownFor()).toBe(chips[1]);
      fire(chips[1]!, "pointerleave", "mouse");
      expect(shownFor()).toBe(chips[0]);
      expect(hoverShownFor()).toBeUndefined();
      // the pinned chip has one tooltip only
      fire(chips[0]!, "pointerenter", "mouse");
      expect(hoverShownFor()).toBeUndefined();
      fire(chips[0]!, "pointerleave", "mouse");
      expect(shownFor()).toBe(chips[0]);

      view["_gaTooltipOutsidePointerDown"](new MouseEvent("pointerdown") as PointerEvent);
      expect(shownFor()).toBeUndefined();
      fire(chips[1]!, "pointerenter", "mouse");
      expect(shownFor()).toBe(chips[1]);
      fire(chips[1]!, "pointerleave", "mouse");
      expect(shownFor()).toBeUndefined();
    });

    it("moves the pinned tooltip to a hovered chip on a click", () => {
      const { view, chips, shownFor, hoverShownFor } = drawChips();
      fire(chips[0]!, "pointerenter", "mouse");
      fire(chips[0]!, "click", "mouse");
      fire(chips[0]!, "pointerleave", "mouse");
      fire(chips[1]!, "pointerenter", "mouse");
      expect(hoverShownFor()).toBe(chips[1]);
      // the click starts outside of the pinned chip
      const pointerDown = new MouseEvent("pointerdown") as PointerEvent;
      Object.defineProperty(pointerDown, "composedPath", { value: () => [chips[1]] });
      view["_gaTooltipOutsidePointerDown"](pointerDown);
      fire(chips[1]!, "click", "mouse");
      expect(shownFor()).toBe(chips[1]);
      expect(hoverShownFor()).toBeUndefined();
      fire(chips[1]!, "pointerleave", "mouse");
      expect(shownFor()).toBe(chips[1]);
    });

    it("hides on a second click of a mouse", () => {
      const { chips, shownFor } = drawChips();
      fire(chips[0]!, "pointerenter", "mouse");
      fire(chips[0]!, "click", "mouse");
      fire(chips[0]!, "click", "mouse");
      expect(shownFor()).toBeUndefined();
    });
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
        // eg. a segment of the room
        withArea("new", { name: "Kitchen", floor: "Ground floor", area_id: null }),
        withArea("existing", { name: "Bath", floor: null, area_id: "bath" }),
        withArea("none", null),
        // a backend without suggested areas
        suggestion("old", "fn", "space", "Room"),
      ],
      providers: { fn: { state: "ok" } },
    };
    const PROJECT_AREAS: ProjectArea[] = [
      { space_id: "room_kitchen", name: "Kitchen", floor: "Ground floor", area_id: null },
      { space_id: "room_bath", name: "Bath", floor: null, area_id: "bath" },
    ];

    /** `projectAreas` null like a backend without `knx/get_suggested_areas` */
    const drawAreas = (projectAreas: ProjectArea[] | null = PROJECT_AREAS) => {
      const drawn = draw(AREA_RESULT);
      // The area registry comes from a context. The provider is not in the document, so the
      // area pickers of the rows stay unconnected like the view.
      const provider = document.createElement("div");
      const contexts = provideHassContexts(provider, {
        areas: { bath: {} },
      } as unknown as HomeAssistant);
      provider.append(drawn.view);
      Reflect.set(drawn.view, "enableUpdating", () => undefined);
      drawn.view.connectedCallback();
      const run = vi.fn();
      Reflect.set(drawn.view, "_projectAreasTask", { value: projectAreas ?? undefined, run });
      drawn.update();
      return { ...drawn, run, contexts };
    };
    const registry = (view: KNXEntitiesSuggestions, id: string) => {
      const item = AREA_RESULT.suggestions.find((candidate) => candidate.id === id)!;
      return view["_area"](item, view["_rowState"](item));
    };

    /** Creates all suggestions - returns the `knx/create_entity` messages by suggestion id. */
    const createAll = async (adjust?: (view: KNXEntitiesSuggestions) => void) => {
      const { view, run, contexts } = drawAreas();
      const callWS = vi.fn(async (msg: Record<string, any>) => ({
        success: true,
        entity_id: msg.type === "knx/create_entity" ? "switch.x" : null,
      }));
      // the API comes from the same provider as the area registry
      contexts.set({ areas: { bath: {} }, callWS } as unknown as HomeAssistant);
      adjust?.(view);
      await view["_createSelected"]();
      const sent = callWS.mock.calls.map(([msg]) => msg);
      return {
        run,
        validated: sent.filter((msg) => msg.type === "knx/validate_entity"),
        created: Object.fromEntries(
          sent
            .filter((msg) => msg.type === "knx/create_entity")
            .map((msg, index) => [AREA_RESULT.suggestions[index].id, msg]),
        ),
      };
    };

    it("shows an area picker in every row only if the backend has areas", () => {
      expect(drawAreas().host.querySelectorAll("knx-area-picker")).toHaveLength(4);
      expect(drawAreas(null).host.querySelectorAll("knx-area-picker")).toHaveLength(0);
    });

    it("preselects the existing area, or the room of the area to create", () => {
      const { view } = drawAreas();
      expect(registry(view, "existing")).toEqual({ area_id: "bath" });
      // the room listed in the picker, not the space of the suggestion within it
      expect(registry(view, "new")).toEqual({ area_from_space: "room_kitchen" });
      expect(registry(view, "none")).toBeUndefined();
      expect(registry(view, "old")).toBeUndefined();
    });

    it("takes the area of a room from the areas reloaded after creating", () => {
      const created = [
        { ...PROJECT_AREAS[0], area_id: "kitchen" },
        { ...PROJECT_AREAS[1], area_id: null },
      ];
      const { view, contexts } = drawAreas(created);
      // not listed by Home Assistant yet - still the room
      expect(registry(view, "new")).toEqual({ area_from_space: "room_kitchen" });
      contexts.set({ areas: { kitchen: {} } } as unknown as HomeAssistant);
      expect(registry(view, "new")).toEqual({ area_id: "kitchen" });
      // the stale area id of the suggestion doesn't count
      expect(registry(view, "existing")).toEqual({ area_from_space: "room_bath" });
    });

    it("creates entities in their area and refreshes the areas afterwards", async () => {
      const { created, validated, run } = await createAll();
      expect(created.new.data.registry).toEqual({ area: { area_from_space: "room_kitchen" } });
      expect(created.existing.data.registry).toEqual({ area: { area_id: "bath" } });
      expect(created.none.data.registry).toBeUndefined();
      // validated with the same registry options - they are checked before anything is created
      expect(validated.map((msg) => msg.data)).toEqual(
        Object.values(created).map((msg) => msg.data),
      );
      // created areas are Home Assistant areas now
      expect(run).toHaveBeenCalled();
    });

    it("creates entities in the area picked - or none", async () => {
      const { created } = await createAll((view) => {
        const [newArea, existing, none] = AREA_RESULT.suggestions;
        view["_updateRowState"](newArea, { area: null });
        view["_updateRowState"](existing, { area: { area_id: "office" } });
        view["_updateRowState"](none, { area: { area_from_space: "room_bath" } });
      });
      expect(created.new.data.registry).toBeUndefined();
      expect(created.existing.data.registry).toEqual({ area: { area_id: "office" } });
      expect(created.none.data.registry).toEqual({ area: { area_from_space: "room_bath" } });
    });

    it("takes the area picked from the picker's value-changed event", () => {
      const { view, host } = drawAreas();
      host
        .querySelector("knx-area-picker[data-suggestion-id='new']")!
        .dispatchEvent(new CustomEvent("value-changed", { detail: { value: undefined } }));
      expect(registry(view, "new")).toBeUndefined();
      host
        .querySelector("knx-area-picker[data-suggestion-id='new']")!
        .dispatchEvent(new CustomEvent("value-changed", { detail: { value: { area_id: "x" } } }));
      expect(registry(view, "new")).toEqual({ area_id: "x" });
    });
  });

  describe("overlapping suggestions", () => {
    const overlapping = (
      id: string,
      source: string,
      overlaps: string[],
      existing: string[] = [],
    ): EntitySuggestion => ({
      ...suggestion(id, source, "1.1.1", "Actuator"),
      overlapping_suggestion_ids: overlaps,
      existing_entity_ids: existing,
    });
    // a ~ b ~ c, but not a ~ c; d ~ e with e configured already
    const OVERLAP_RESULT: EntitySuggestionsResult = {
      suggestions: [
        overlapping("a", "cfg", ["b"]),
        overlapping("b", "fn", ["a", "c"]),
        overlapping("c", "fb", ["b"]),
        overlapping("e", "cfg", ["d"], ["light.e"]),
        overlapping("d", "fn", ["e"]),
      ],
      providers: { fb: { state: "ok" }, fn: { state: "ok" }, cfg: { state: "ok" } },
    };
    const byId = (id: string) => OVERLAP_RESULT.suggestions.find((item) => item.id === id)!;
    const rowOf = (host: ShadowRoot, id: string) =>
      host.querySelector(`ha-checkbox[data-suggestion-id="${id}"]`)!.closest(".row")!;

    it("selects only the first of overlapping suggestions - not transitively", () => {
      const { view } = draw(OVERLAP_RESULT);
      const selected = (id: string) => view["_rowState"](byId(id)).selected;
      expect(selected("a")).toBe(true);
      expect(selected("b")).toBe(false);
      expect(selected("c")).toBe(true);
      expect(selected("e")).toBe(false);
      expect(selected("d")).toBe(false);
    });

    it("names the alternatives and warns while both are selected", () => {
      const { view, host, update } = draw(OVERLAP_RESULT);
      const hint = (id: string) => rowOf(host, id).querySelector(".overlap");
      expect(hint("a")).not.toBeNull();
      expect(hint("a")!.classList.contains("existing")).toBe(false);
      expect(view["_overlapInfo"](byId("a"))).toBeDefined();

      // selecting the alternative manually is possible - and flagged
      view["_updateRowState"](byId("b"), { selected: true });
      update();
      expect(view["_rowState"](byId("b")).selected).toBe(true);
      expect(hint("a")!.classList.contains("existing")).toBe(true);
      expect(hint("b")!.classList.contains("existing")).toBe(true);
    });

    it("names a configured channel after its building function", () => {
      const fn: EntitySuggestion = {
        ...overlapping("fn", "fn", ["cfg", "cfg_device"]),
        suggested_name: "Kitchen ceiling",
        space_id: "P-2",
        suggested_area: { name: "Kitchen", floor: null, area_id: null },
      };
      // placed at the location of its device
      const cfgDevice: EntitySuggestion = {
        ...overlapping("cfg_device", "cfg", ["fn"]),
        suggested_name: "Channel B",
        space_id: "P-3",
        suggested_area: { name: "Utility room", floor: null, area_id: null },
      };
      const cfg: EntitySuggestion = {
        ...overlapping("cfg", "cfg", ["fn"]),
        suggested_name: "Channel A",
      };
      const alone: EntitySuggestion = {
        ...overlapping("alone", "cfg", []),
        suggested_name: "Channel C",
        space_id: "P-3",
        suggested_area: { name: "Utility room", floor: null, area_id: null },
      };
      const { view } = draw({ ...OVERLAP_RESULT, suggestions: [cfg, cfgDevice, alone, fn] });
      const rowState = (item: EntitySuggestion) => view["_rowState"](item);
      for (const item of [cfg, cfgDevice]) {
        expect(rowState(item).name).toBe("Kitchen ceiling");
        expect(view["_area"](item, rowState(item))).toEqual({ area_from_space: "P-2" });
        // the configuration is still the one of the configured channel
        expect(rowState(item).platform).toBe("switch");
      }
      // without a building function a configured channel keeps its own name and area
      expect(rowState(alone).name).toBe("Channel C");
      expect(view["_area"](alone, rowState(alone))).toEqual({ area_from_space: "P-3" });
      // the building function itself is left as it is
      expect(rowState(fn).name).toBe("Kitchen ceiling");
      expect(rowState(fn).selected).toBe(false);
    });

    it("shows no hint for backends without overlaps", () => {
      const { host } = draw(RESULT);
      expect(host.querySelector(".overlap")).toBeNull();
    });
  });
});
