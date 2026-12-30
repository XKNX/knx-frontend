import { render } from "lit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { getStorage } from "@ha/common/decorators/storage";
import { fireEvent } from "@ha/common/dom/fire_event";

import { connectToHassContexts } from "../../test/helpers/hass-contexts";
import { createMockHass } from "../../test/helpers/mock-hass";
import type { KNX } from "../types/knx";
import { clearListSearches, setListSearch } from "../utils/list-search";

import { KNXExposeView } from "./expose_view";

const FILTERS_KEY = "knx-expose-view-table-filters";
const session = getStorage("sessionStorage");

const exposes = [
  { entity_id: "light.kitchen", area_id: "kitchen" },
  { entity_id: "sensor.office", area_id: "office" },
];

/** Opens the list like a new visit, rendered without connecting it to a backend. */
const openView = () => {
  const view = new KNXExposeView();
  view.hass = { ...createMockHass(), states: {} } as any;
  // the registries come from contexts
  const registries = {
    ...view.hass,
    areas: { kitchen: { name: "Kitchen" }, office: { name: "Office" } },
    devices: {},
  } as any;
  const contexts = connectToHassContexts(view, registries);
  view.knx = { localize: (key: string) => key } as KNX;
  view.narrow = false;
  view.route = { prefix: "/knx/expose", path: "/view" };
  Reflect.set(view, "_exposeGroupsCtx", { groups: {} });
  // the exposes are taken from the expose groups when assigned
  Object.defineProperty(view, "_exposes", { value: exposes });
  // the first update enables HA's storage setter
  Reflect.set(view, "__initialized", true);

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
    /** Replaces registries like Home Assistant does on a registry update. */
    setRegistries: (changed: Record<string, unknown>) =>
      contexts.set({ ...registries, ...changed }),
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
  };
};

describe("KNXExposeView filters and search", () => {
  beforeEach(() => {
    session.setValue(FILTERS_KEY, undefined);
    clearListSearches();
  });

  afterEach(() => {
    document.body.replaceChildren();
  });

  // Protects the memoized row builder: it takes the registries as arguments, so a renamed
  // area shows up without anything else changing - and the rows are kept (the data table is
  // not rebuilt) as long as no registry was replaced.
  it("rebuilds the rows only when a registry is replaced", () => {
    const { rows, setRegistries } = openView();
    const before = rows();
    expect(before.map((row) => row.area_name)).toEqual(["Kitchen", "Office"]);
    expect(rows()).toBe(before);

    setRegistries({ areas: { kitchen: { name: "Cuisine" }, office: { name: "Office" } } });
    expect(rows().map((row) => row.area_name)).toEqual(["Cuisine", "Office"]);
  });

  // Protects the domain names: the row builder takes Home Assistant's localize as an argument,
  // so the rows are rebuilt when the language is changed.
  it("names the domains again when localize is replaced", () => {
    const { rows, setRegistries } = openView();
    const domains = rows().map((row) => row.domain);

    setRegistries({ localize: (key: string) => `${key} (de)` });
    expect(rows().map((row) => row.domain)).toEqual(
      domains.map((domain) => `component.${domain}.title (de)`),
    );
  });

  it("restores filters and search when the list is opened again", () => {
    const first = openView();
    expect(first.shown()).toHaveLength(2);
    first.select("area", ["kitchen"]);
    fireEvent(first.table, "search-changed", { value: "kit" });

    const { table, shown } = openView();
    expect(shown()).toEqual(["light.kitchen"]);
    expect(table.filters).toBe(1);
    expect(table.filter).toBe("kit");
    expect(window.localStorage.getItem(FILTERS_KEY)).toBeNull();
  });

  it("clears the stored filters and search", () => {
    session.setValue(FILTERS_KEY, { domain: ["light"] });
    setListSearch("expose", "kitchen");
    const first = openView();
    fireEvent(first.table, "clear-filter");
    fireEvent(first.table, "search-changed", { value: "" });

    const { table, shown } = openView();
    expect(shown()).toHaveLength(2);
    expect(table.filters).toBe(0);
    expect(table.filter).toBe("");
  });

  it("ignores stored selections which do not exist anymore", () => {
    session.setValue(FILTERS_KEY, { area: ["deleted"], domain: ["cover"] });
    const { table, shown } = openView();
    expect(shown()).toHaveLength(2);
    expect(table.filters).toBe(0);
  });
});
