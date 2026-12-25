import { afterEach, describe, expect, it, vi } from "vitest";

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
