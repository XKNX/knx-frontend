import { render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getStorage } from "@ha/common/decorators/storage";
import { fireEvent } from "@ha/common/dom/fire_event";
import { filterData } from "@ha/components/data-table/sort-filter";
import "@ha/components/data-table/sort-filter-worker";

import { connectToHassContexts } from "../../test/helpers/hass-contexts";
import { createMockHass } from "../../test/helpers/mock-hass";
import type { KNX } from "../types/knx";
import { setCreatedEntity, takeCreatedEntity } from "../utils/created-entity";
import { scrollDataTableRowIntoView } from "../utils/data-table-row";
import { clearListSearches, setListSearch } from "../utils/list-search";

import { KNXEntitiesView } from "./entities_view";

vi.mock("../utils/data-table-row", () => ({
  scrollDataTableRowIntoView: vi.fn().mockResolvedValue(true),
}));

// the search of the data table runs in a worker - here the data table's own call reaches the
// functions of the worker directly
const worker = vi.hoisted(() => ({ api: undefined as unknown }));
vi.mock("comlink", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  expose: (api: unknown) => {
    worker.api = api;
  },
  wrap: () => worker.api,
}));
vi.stubGlobal("Worker", class extends EventTarget {});

const entries = [
  { id: "registry-1", entity_id: "light.kitchen" },
  { id: "registry-2", entity_id: "switch.outlet" },
];

// group addresses for any entity asked for
const allEntities = new Proxy({}, { get: () => ({}) });

// A view that is not rendered: its data table is replaced by a stand-in.
const createView = () => {
  const view = new KNXEntitiesView();
  const dataTable: { activeRowId?: string } = {};
  Reflect.set(view, "_getDataTable", async () => dataTable);
  // connecting without rendering - the created entity is taken over here
  Reflect.set(view, "enableUpdating", () => undefined);
  view.connectedCallback();
  // every KNX entity of the context is listed
  Reflect.set(view, "_entitiesByGroupCtx", { groups: {}, entities: entries });
  Reflect.set(view, "_getGroupAddressesByEntity", () => allEntities);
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
    Reflect.set(view, "_entitiesByGroupCtx", { groups: {}, entities: withNew });
    view["updated"](new Map());
    await settled();
    expect(dataTable.activeRowId).toBe("registry-3");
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
  const session = getStorage("sessionStorage");

  const listed = [
    { id: "1", entity_id: "light.kitchen", device_id: "dev-1", area_id: "kitchen", labels: [] },
    { id: "2", entity_id: "switch.outlet", device_id: "dev-2", area_id: "office", labels: [] },
    { id: "3", entity_id: "light.office", device_id: "dev-2", area_id: "office", labels: [] },
  ];

  /** Opens the list like a new visit, rendered without connecting it to a backend. */
  const openView = (rows = listed) => {
    const view = new KNXEntitiesView();
    // the registries come from contexts - connecting also takes over the created entity
    const registries = {
      ...createMockHass(),
      areas: { kitchen: { name: "Kitchen" }, office: { name: "Office" } },
      devices: { "dev-1": { name: "Device 1" }, "dev-2": { name: "Device 2" } },
    } as any;
    const contexts = connectToHassContexts(view, registries);
    view.knx = {} as KNX;
    view.narrow = false;
    view.route = { prefix: "/knx/entities", path: "/view" };
    Reflect.set(view, "_entitiesByGroupCtx", { groups: {}, entities: rows });
    Reflect.set(view, "_getGroupAddressesByEntity", () => allEntities);
    // the first update enables HA's storage setter
    Reflect.set(view, "__initialized", true);
    view["willUpdate"](new Map());

    const host = document.createElement("div");
    const update = () => render(view["render"](), host, { host: view });
    update();
    const table = host.querySelector("hass-tabs-subpage-data-table")!;
    return {
      table,
      rows: () => {
        update();
        return table.data;
      },
      areaFilter: () => {
        update();
        return host.querySelector<HTMLElement & { data: unknown }>('[data-filter="area"]')!.data;
      },
      domainFilter: () => {
        update();
        return host.querySelector<HTMLElement & { data: unknown }>('[data-filter="domain"]')!.data;
      },
      /** Replaces registries like Home Assistant does on a registry update. */
      setRegistries: (changed: Record<string, unknown>) =>
        contexts.set({ ...registries, ...changed }),
      shown: () => {
        update();
        return table.data.map((row) => row.entity_id);
      },
      // the rows left by the search of the data table
      found: async () => {
        update();
        const matches = await filterData(table.data, table.columns, table.filter);
        return matches.map((row) => row.entity_id);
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
    clearListSearches();
    window.history.replaceState(null, "", "/knx/entities/view");
  });

  afterEach(() => {
    document.body.replaceChildren();
  });

  // Protects the memoized row and filter builders: they take the registries as arguments, so
  // a renamed area or device shows up without anything else changing.
  it("rebuilds rows and filter items when a registry is replaced", () => {
    const { rows, areaFilter, setRegistries } = openView();
    expect(rows()[0]).toMatchObject({ area_name: "Kitchen", device_name: "Device 1" });

    setRegistries({ areas: { kitchen: { name: "Cuisine" }, office: { name: "Office" } } });
    expect(rows()[0]).toMatchObject({ area_name: "Cuisine", device_name: "Device 1" });
    expect(areaFilter()).toEqual([
      { id: "kitchen", name: "Cuisine" },
      { id: "office", name: "Office" },
    ]);

    setRegistries({ devices: { "dev-1": { name: "Actuator" } } });
    expect(rows().map((row) => row.device_name)).toEqual(["Actuator", "", ""]);
  });

  // Protects the domain names: the builders take Home Assistant's localize as an argument, so
  // the rows and the domain filter are rebuilt when the language is changed.
  it("names the domains again when localize is replaced", () => {
    const { rows, domainFilter, setRegistries } = openView();
    // no title loaded - the domain itself
    expect(rows().map((row) => row.domain)).toEqual(["light", "switch", "light"]);

    setRegistries({ localize: (key: string) => (key === "component.light.title" ? "Licht" : "") });
    expect(rows().map((row) => row.domain)).toEqual(["Licht", "switch", "Licht"]);
    expect(domainFilter()).toEqual([
      { id: "light", name: "Licht" },
      { id: "switch", name: "switch" },
    ]);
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

  it("stores the filters for the browser session, the search not at all", () => {
    const { table, select } = openView();
    select("domain", ["light"]);
    fireEvent(table, "search-changed", { value: "kitchen" });

    expect(window.sessionStorage.getItem(FILTERS_KEY)).toBe('{"domain":["light"]}');
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain("kitchen");
    expect(window.localStorage.getItem(FILTERS_KEY)).toBeNull();
  });

  it("clears the stored filters and search", () => {
    session.setValue(FILTERS_KEY, { domain: ["light"] });
    setListSearch("entities", "kitchen");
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

  it("opens with an empty search but the same filters after the dashboard was shown", () => {
    const first = openView();
    first.select("domain", ["light"]);
    fireEvent(first.table, "search-changed", { value: "kitchen" });
    clearListSearches();

    const { table } = openView();
    expect(table.filter).toBe("");
    expect(table.filters).toBe(1);
  });

  describe("with a created entity they would hide", () => {
    beforeEach(() => {
      session.setValue(FILTERS_KEY, { domain: ["light"] });
      setListSearch("entities", "device 1 kitchen");
      setCreatedEntity("switch.outlet");
    });

    it("shows it next to the matching ones", async () => {
      const { found, table } = openView();
      expect(await found()).toEqual(["light.kitchen", "switch.outlet"]);
      // filters and search are left as they are
      expect(table.filters).toBe(1);
      expect(table.filter).toBe("device 1 kitchen");
    });

    it("shows only the one just created, until the list is left", async () => {
      openView();
      setCreatedEntity("light.office");
      expect(await openView().found()).toEqual(["light.kitchen", "light.office"]);
      expect(await openView().found()).toEqual(["light.kitchen"]);
    });

    it("hides it when a filter is changed", async () => {
      const { found, select } = openView();
      select("area", ["kitchen"]);
      expect(await found()).toEqual(["light.kitchen"]);
      expect(await openView().found()).toEqual(["light.kitchen"]);
    });

    it("hides it when the search is changed", async () => {
      const { found, table } = openView();
      fireEvent(table, "search-changed", { value: "office" });
      expect(await found()).toEqual(["light.office"]);
      expect(await openView().found()).toEqual(["light.office"]);
    });

    it("shows it in the list of a device link", async () => {
      window.history.replaceState(null, "", "/knx/entities/view?device_id=dev-1");
      expect(await openView().found()).toEqual(["light.kitchen", "switch.outlet"]);
    });
  });

  describe("opened by a device link", () => {
    beforeEach(() => {
      session.setValue(FILTERS_KEY, { domain: ["light"], area: ["kitchen"] });
      setListSearch("entities", "kitchen");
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
