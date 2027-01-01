import { ContextProvider } from "@lit/context";
import { LitElement, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ExtEntityRegistryEntry } from "@ha/data/entity/entity_registry";

import { provideEntityStates } from "../../test/helpers/entity-states";
import { provideHassContexts } from "../../test/helpers/hass-contexts";
import { createMockHass } from "../../test/helpers/mock-hass";
import type { IconOverflowMenuItem } from "../components/knx-icon-overflow-menu";
import { exposeGroupsContext } from "../data/knx-expose-groups-context";
import en from "../localize/languages/en.json";

import type { EntityRow } from "./expose_view";
import { KNXExposeView } from "./expose_view";

// not rendered - only the data and columns handed to the data table are of interest
vi.mock("@ha/layouts/hass-loading-screen", () => ({}));
vi.mock("@ha/components/ha-button", async () => ({ HaButton: (await import("lit")).LitElement }));
vi.mock("@ha/layouts/hass-tabs-subpage-data-table", () => ({}));
vi.mock("../components/data-table/filter/knx-list-filter", () => ({}));

type RegistryEntries = Record<string, ExtEntityRegistryEntry | null>;

// the subscriptions to registry entries, with the entities each one follows
const registrySubscriptions = vi.hoisted(
  () => [] as { entityIds: string[]; onChange: (entries: RegistryEntries) => void }[],
);
vi.mock("@ha/data/entity/entity_registry", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  subscribeEntityRegistryEntries: async (
    _connection: unknown,
    request: { entity_ids: string[] },
    onChange: (entries: RegistryEntries) => void,
  ) => {
    registrySubscriptions.push({ entityIds: request.entity_ids, onChange });
    return () => undefined;
  },
}));

/** Answers like Home Assistant: an entry or null for each entity followed. */
const setRegistry = (registry: ExtEntityRegistryEntry[]) => {
  const { entityIds, onChange } = registrySubscriptions[registrySubscriptions.length - 1];
  onChange(
    Object.fromEntries(
      entityIds.map((id) => [id, registry.find((entry) => entry.entity_id === id) ?? null]),
    ),
  );
};

class ContextHost extends LitElement {
  groups = new ContextProvider(this, { context: exposeGroupsContext, initialValue: null });

  protected createRenderRoot() {
    return this;
  }
}
customElements.define("test-expose-context-host", ContextHost);

declare global {
  interface HTMLElementTagNameMap {
    "test-expose-context-host": ContextHost;
  }
}

const registry = [
  { id: "1", entity_id: "light.disabled", disabled_by: "user", original_name: "Disabled light" },
] as any[];

const states = {
  "light.yaml": { entity_id: "light.yaml", state: "on", attributes: { friendly_name: "YAML" } },
};

const exposeGroups = (...entityIds: string[]) => ({
  groups: Object.fromEntries(
    entityIds.map((id) => [id, [{ ga: "1/2/3", ui: !id.endsWith("_yaml_expose") }]]),
  ),
  loading: false,
  error: null,
  reload: vi.fn(),
});

const createHass = (overrides: Record<string, unknown> = {}) =>
  ({
    ...createMockHass(),
    connection: {},
    config: { state: "RUNNING" },
    devices: {},
    areas: {},
    ...overrides,
  }) as any;

const openView = async ({ narrow = false, hass = createHass(), statesLoaded = true } = {}) => {
  const host = new ContextHost();
  const entityStates = provideEntityStates(host, statesLoaded ? states : undefined);
  const hassContexts = provideHassContexts(host, hass);
  const view = new KNXExposeView();
  view.narrow = narrow;
  view.route = { prefix: "/knx/expose", path: "/view" };
  host.append(view);
  document.body.append(host);
  await view.updateComplete;

  const table = () => view.shadowRoot!.querySelector("hass-tabs-subpage-data-table") as any;
  const row = (entityId: string): EntityRow =>
    table().data.find((item: EntityRow) => item.entity_id === entityId);
  const cell = (column: string, entityId: string) => {
    const container = document.createElement("div");
    render(table().columns[column].template(row(entityId)), container);
    return container;
  };
  return { host, view, entityStates, hassContexts, row, cell };
};

const openLoadedView = async (options?: Parameters<typeof openView>[0]) => {
  const result = await openView(options);
  result.host.groups.setValue(exposeGroups("light.gone", "light.yaml", "light.disabled"));
  await result.view.updateComplete;
  setRegistry(registry);
  await result.view.updateComplete;
  return result;
};

describe("KNXExposeView missing entity", () => {
  afterEach(() => {
    document.body.replaceChildren();
    registrySubscriptions.length = 0;
  });

  it("follows the registry entries of the exposes listed only", async () => {
    const { host, view } = await openView();
    expect(registrySubscriptions).toHaveLength(0);

    host.groups.setValue(exposeGroups("light.one", "light.two", "light.other_yaml_expose"));
    await view.updateComplete;
    expect(registrySubscriptions.map(({ entityIds }) => entityIds)).toEqual([
      ["light.one", "light.two"],
    ]);

    // loaded again without a change
    host.groups.setValue(exposeGroups("light.one", "light.two", "light.other_yaml_expose"));
    await view.updateComplete;
    expect(registrySubscriptions).toHaveLength(1);

    host.groups.setValue(exposeGroups("light.one"));
    await view.updateComplete;
    expect(registrySubscriptions[registrySubscriptions.length - 1].entityIds).toEqual([
      "light.one",
    ]);
  });

  it("flags only the entity with neither state nor registry entry", async () => {
    const { row, cell } = await openLoadedView();

    expect(row("light.gone")).toMatchObject({ missing: true, friendly_name: "light.gone" });
    const icon = cell("icon", "light.gone").querySelector("ha-svg-icon")!;
    expect(icon.getAttribute("aria-label")).toBe(en.expose_entity_missing_title);
    const tooltip = cell("icon", "light.gone").querySelector("ha-tooltip")!;
    expect(tooltip.for).toBe(icon.id);
    expect(tooltip.textContent).toBe(en.expose_entity_missing_description);

    expect(row("light.yaml")).toMatchObject({ missing: false, friendly_name: "YAML" });
    expect(cell("icon", "light.yaml").querySelector("ha-state-icon")).not.toBeNull();

    expect(row("light.disabled")).toMatchObject({
      missing: false,
      disabled: true,
      friendly_name: "Disabled light",
    });
    expect(cell("icon", "light.disabled").querySelector("ha-tooltip")).toBeNull();
  });

  it("shows the icon next to the name on narrow screens only", async () => {
    const narrow = await openLoadedView({ narrow: true });
    const name = narrow.cell("friendly_name", "light.gone");
    expect(name.querySelector("ha-svg-icon")).not.toBeNull();
    expect(name.textContent).toContain("light.gone");
    expect(narrow.cell("friendly_name", "light.yaml").querySelector("ha-svg-icon")).toBeNull();

    const wide = await openLoadedView();
    expect(wide.cell("friendly_name", "light.gone").querySelector("ha-svg-icon")).toBeNull();
  });

  it("disables only the details action", async () => {
    const { cell } = await openLoadedView();
    const disabled = (entityId: string) =>
      (cell("actions", entityId).querySelector("knx-icon-overflow-menu") as any).items.map(
        (item: IconOverflowMenuItem) => !!item.disabled,
      );
    expect(disabled("light.gone")).toEqual([true, false, false, false]);
    expect(disabled("light.yaml")).toEqual([false, false, false, false]);
  });

  it("clears the warning when the entity gets a state or a registry entry", async () => {
    const { view, entityStates, row } = await openLoadedView();
    entityStates.set({ ...states, "light.gone": { state: "on" } });
    await view.updateComplete;
    expect(row("light.gone").missing).toBe(false);

    entityStates.set(states);
    await view.updateComplete;
    expect(row("light.gone").missing).toBe(true);

    setRegistry([...registry, { id: "2", entity_id: "light.gone" }]);
    await view.updateComplete;
    expect(row("light.gone").missing).toBe(false);
  });

  it("waits for the entity states", async () => {
    const { host, view, entityStates, row } = await openView({ statesLoaded: false });
    host.groups.setValue(exposeGroups("light.gone"));
    await view.updateComplete;
    setRegistry(registry);
    await view.updateComplete;
    expect(row("light.gone").missing).toBe(false);

    entityStates.set(states);
    await view.updateComplete;
    expect(row("light.gone").missing).toBe(true);
  });

  it("waits for the registry entries and the start of Home Assistant", async () => {
    const { host, view, hassContexts, row } = await openView({
      hass: createHass({ config: { state: "STARTING" } }),
    });
    host.groups.setValue(exposeGroups("light.gone"));
    await view.updateComplete;
    expect(row("light.gone")).toMatchObject({ missing: false, friendly_name: "light.gone" });

    hassContexts.set(createHass());
    await view.updateComplete;
    expect(row("light.gone").missing).toBe(false); // registry entries not loaded

    setRegistry(registry);
    await view.updateComplete;
    expect(row("light.gone").missing).toBe(true);
  });
});
