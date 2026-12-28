import { render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getStorage } from "@ha/common/decorators/storage";
import { fireEvent } from "@ha/common/dom/fire_event";

import { createMockHass } from "../../test/helpers/mock-hass";
import type { KNX } from "../types/knx";
import { setCreatedEntity, takeCreatedEntity } from "../utils/created-entity";
import { scrollDataTableRowIntoView } from "../utils/data-table-row";

import { KNXEntitiesView } from "./entities_view";

vi.mock("../utils/data-table-row", () => ({
  scrollDataTableRowIntoView: vi.fn().mockResolvedValue(true),
}));

const entries = [
  { id: "registry-1", entity_id: "light.kitchen" },
  { id: "registry-2", entity_id: "switch.outlet" },
];

// A view that is not rendered: its data table is replaced by a stand-in.
const createView = (shownRows = entries) => {
  const view = new KNXEntitiesView();
  const dataTable: { activeRowId?: string } = {};
  Reflect.set(view, "_getDataTable", async () => dataTable);
  // connecting without rendering - the created entity is taken over here
  Reflect.set(view, "enableUpdating", () => undefined);
  view.connectedCallback();
  // the registry entries are filtered to the KNX entities when assigned
  Reflect.set(view, "_entitiesByGroupCtx", { groups: {} });
  Reflect.set(view, "_getGroupAddressesByEntity", () => new Proxy({}, { get: () => ({}) }));
  Reflect.set(view, "_knx_entities", entries);
  Reflect.set(view, "_shownRows", () => shownRows);
  return { view, dataTable };
};

const settled = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

describe("KNXEntitiesView created entity", () => {
  afterEach(() => {
    takeCreatedEntity();
    vi.mocked(scrollDataTableRowIntoView).mockClear();
  });

  it("marks the row of the created entity and scrolls to it", async () => {
    setCreatedEntity("switch.outlet");
    const { view, dataTable } = createView();
    view["updated"](new Map());
    await settled();

    // rows are identified by the registry id
    expect(dataTable.activeRowId).toBe("registry-2");
    expect(scrollDataTableRowIntoView).toHaveBeenCalledTimes(1);
    expect(vi.mocked(scrollDataTableRowIntoView).mock.calls[0].slice(0, 2)).toEqual([
      dataTable,
      "registry-2",
    ]);
    // handed over once - the next visit of the list marks nothing
    expect(takeCreatedEntity()).toBeUndefined();

    view["updated"](new Map());
    await settled();
    expect(scrollDataTableRowIntoView).toHaveBeenCalledTimes(1);
  });

  it("marks nothing without a created entity", async () => {
    const { view, dataTable } = createView();
    view["updated"](new Map());
    await settled();
    expect(dataTable.activeRowId).toBeUndefined();
    expect(scrollDataTableRowIntoView).not.toHaveBeenCalled();
  });

  it("waits for the entity to show up in the registry", async () => {
    setCreatedEntity("cover.blind");
    const { view, dataTable } = createView();
    view["updated"](new Map());
    await settled();
    expect(dataTable.activeRowId).toBeUndefined();

    const withNew = [...entries, { id: "registry-3", entity_id: "cover.blind" }];
    Reflect.set(view, "_knx_entities", withNew);
    Reflect.set(view, "_shownRows", () => withNew);
    view["updated"](new Map());
    await settled();
    expect(dataTable.activeRowId).toBe("registry-3");
    expect(scrollDataTableRowIntoView).toHaveBeenCalledTimes(1);
  });

  it("scrolls to a row hidden by a filter once it is shown", async () => {
    setCreatedEntity("switch.outlet");
    const { view, dataTable } = createView([entries[0]]);
    view["updated"](new Map());
    await settled();
    expect(dataTable.activeRowId).toBe("registry-2");
    expect(scrollDataTableRowIntoView).not.toHaveBeenCalled();

    Reflect.set(view, "_shownRows", () => entries);
    view["updated"](new Map());
    await settled();
    expect(scrollDataTableRowIntoView).toHaveBeenCalledTimes(1);
  });

  it.each(["pointerdown", "keydown"])("removes the mark on %s", async (type) => {
    setCreatedEntity("switch.outlet");
    const { view, dataTable } = createView();
    view["updated"](new Map());
    await settled();
    expect(dataTable.activeRowId).toBe("registry-2");

    view.dispatchEvent(new Event(type));
    await settled();
    expect(dataTable.activeRowId).toBeUndefined();

    // and does not set it again
    view["updated"](new Map());
    await settled();
    expect(dataTable.activeRowId).toBeUndefined();
  });

  it("removes the mark when the list is left", async () => {
    setCreatedEntity("switch.outlet");
    const { view, dataTable } = createView();
    view["updated"](new Map());
    await settled();

    view.disconnectedCallback();
    await settled();
    expect(dataTable.activeRowId).toBeUndefined();
  });
});

describe("KNXEntitiesView filters and search", () => {
  const FILTERS_KEY = "knx-entities-view-table-filters";
  const SEARCH_KEY = "knx-entities-view-table-search";
  const session = getStorage("sessionStorage");

  const listed = [
    { id: "1", entity_id: "light.kitchen", device_id: "dev-1", area_id: "kitchen", labels: [] },
    { id: "2", entity_id: "switch.outlet", device_id: "dev-2", area_id: "office", labels: [] },
    { id: "3", entity_id: "light.office", device_id: "dev-2", area_id: "office", labels: [] },
  ];

  /** Opens the list like a new visit, rendered without connecting it to a backend. */
  const openView = (rows = listed) => {
    const view = new KNXEntitiesView();
    view.hass = {
      ...createMockHass(),
      states: {},
      areas: { kitchen: { name: "Kitchen" }, office: { name: "Office" } },
      devices: { "dev-1": { name: "Device 1" }, "dev-2": { name: "Device 2" } },
    } as any;
    view.knx = { localize: (key: string) => key } as KNX;
    view.narrow = false;
    view.route = { prefix: "/knx/entities", path: "/view" };
    Reflect.set(view, "_entitiesByGroupCtx", { groups: {} });
    Reflect.set(view, "_getGroupAddressesByEntity", () => new Proxy({}, { get: () => ({}) }));
    Reflect.set(view, "_knx_entities", rows);
    // the first update enables HA's storage setter
    Reflect.set(view, "__initialized", true);
    view["willUpdate"](new Map([["hass", undefined]]));

    const host = document.createElement("div");
    const update = () => render(view["render"](), host, { host: view });
    update();
    const table = host.querySelector("hass-tabs-subpage-data-table")!;
    return {
      table,
      shown: () => {
        update();
        return table.data.map((row) => row.entity_id);
      },
      select: (filter: string, value: string[]) =>
        fireEvent(
          host.querySelector<HTMLElement>(`[data-filter="${filter}"]`)!,
          "selection-changed",
          { value },
        ),
      selected: (filter: string) =>
        host.querySelector<HTMLElement & { selectedOptions?: string[] }>(
          `[data-filter="${filter}"]`,
        )!.selectedOptions,
    };
  };

  beforeEach(() => {
    session.setValue(FILTERS_KEY, undefined);
    session.setValue(SEARCH_KEY, undefined);
    window.history.replaceState(null, "", "/knx/entities/view");
  });

  it("restores filters and search when the list is opened again", () => {
    const first = openView();
    expect(first.shown()).toHaveLength(3);
    first.select("domain", ["light"]);
    first.select("area", ["office"]);
    fireEvent(first.table, "search-changed", { value: "off" });

    const { table, shown, selected } = openView();
    expect(shown()).toEqual(["light.office"]);
    expect(selected("domain")).toEqual(["light"]);
    expect(table.filters).toBe(2);
    expect(table.filter).toBe("off");
  });

  it("stores them for the browser session only", () => {
    const { table, select } = openView();
    select("domain", ["light"]);
    fireEvent(table, "search-changed", { value: "kitchen" });

    expect(window.sessionStorage.getItem(FILTERS_KEY)).toBe('{"domain":["light"]}');
    expect(window.sessionStorage.getItem(SEARCH_KEY)).toBe('"kitchen"');
    expect(window.localStorage.getItem(FILTERS_KEY)).toBeNull();
    expect(window.localStorage.getItem(SEARCH_KEY)).toBeNull();
  });

  it("clears the stored filters and search", () => {
    session.setValue(FILTERS_KEY, { domain: ["light"] });
    session.setValue(SEARCH_KEY, "kitchen");
    const first = openView();
    fireEvent(first.table, "clear-filter");
    // clearing the filters keeps the search
    expect(openView().table.filter).toBe("kitchen");
    fireEvent(first.table, "search-changed", { value: "" });

    const { table, shown } = openView();
    expect(shown()).toHaveLength(3);
    expect(table.filters).toBe(0);
    expect(table.filter).toBe("");
  });

  it("ignores stored selections which do not exist anymore", () => {
    session.setValue(FILTERS_KEY, { area: ["deleted"], device: ["gone"], domain: ["cover"] });
    const { table, shown, select } = openView();
    expect(shown()).toHaveLength(3);
    expect(table.filters).toBe(0);

    select("domain", ["switch"]);
    expect(shown()).toEqual(["switch.outlet"]);
    expect(session.getValue(FILTERS_KEY)).toEqual({ area: [], device: [], domain: ["switch"] });
  });

  it("keeps stored selections while the entities are not loaded yet", () => {
    session.setValue(FILTERS_KEY, { domain: ["light"] });
    expect(openView([]).shown()).toEqual([]);
    expect(openView().shown()).toEqual(["light.kitchen", "light.office"]);
  });

  describe("opened by a device link", () => {
    beforeEach(() => {
      session.setValue(FILTERS_KEY, { domain: ["light"], area: ["kitchen"] });
      session.setValue(SEARCH_KEY, "kitchen");
      window.history.replaceState(null, "", "/knx/entities/view?device_id=dev-2");
    });

    it("shows the device instead of the stored filters and search, without storing it", () => {
      const { table, shown, selected } = openView();
      expect(shown()).toEqual(["switch.outlet", "light.office"]);
      expect(selected("device")).toEqual(["dev-2"]);
      expect(table.filter).toBe("");

      window.history.replaceState(null, "", "/knx/entities/view");
      const next = openView();
      expect(next.shown()).toEqual(["light.kitchen"]);
      expect(next.table.filter).toBe("kitchen");
    });

    it("shows all entities for a device without KNX entities", () => {
      window.history.replaceState(null, "", "/knx/entities/view?device_id=unknown");
      const { table, shown } = openView();
      expect(shown()).toHaveLength(3);
      expect(table.filter).toBe("");
    });

    it("restores what the user changed after following the link", () => {
      const first = openView();
      first.select("domain", ["light"]);
      expect(window.location.search).toBe("");
      expect(openView().shown()).toEqual(["light.office"]);

      fireEvent(first.table, "clear-filter");
      expect(openView().shown()).toHaveLength(3);
    });
  });
});
