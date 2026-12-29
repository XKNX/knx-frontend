import { ContextProvider } from "@lit/context";
import type { Connection } from "home-assistant-js-websocket";
import { LitElement, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fullEntitiesContext } from "@ha/data/context";
import type { EntityRegistryEntry } from "@ha/data/entity/entity_registry";
import { LazyContextProvider } from "@ha/state/lazy-context-provider";

import { provideEntityStates } from "../../test/helpers/entity-states";
import { provideHassContexts } from "../../test/helpers/hass-contexts";
import { createMockHass } from "../../test/helpers/mock-hass";
import type { IconOverflowMenuItem } from "../components/knx-icon-overflow-menu";
import { exposeGroupsContext } from "../data/knx-expose-groups-context";
import en from "../localize/languages/en.json";
import { localize } from "../localize/localize";
import type { KNX } from "../types/knx";

import type { EntityRow } from "./expose_view";
import { KNXExposeView } from "./expose_view";

// not rendered - only the data and columns handed to the data table are of interest
vi.mock("@ha/layouts/hass-loading-screen", () => ({}));
vi.mock("@ha/components/ha-button", async () => ({ HaButton: (await import("lit")).LitElement }));
vi.mock("@ha/layouts/hass-tabs-subpage-data-table", () => ({}));
vi.mock("../components/data-table/filter/knx-list-filter", () => ({}));

class ContextHost extends LitElement {
  setRegistry!: (entries: EntityRegistryEntry[]) => void;

  // like in Home Assistant: consumers get no value until the registry is loaded
  registry = new LazyContextProvider(this, {
    context: fullEntitiesContext,
    subscribeFn: (_connection, setValue) => {
      this.setRegistry = setValue;
      return () => undefined;
    },
  });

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
  groups: Object.fromEntries(entityIds.map((id) => [id, [{ ga: "1/2/3", ui: true }]])),
  loading: false,
  error: null,
  reload: vi.fn(),
});

const createHass = (overrides: Record<string, unknown> = {}) =>
  ({
    ...createMockHass(),
    config: { state: "RUNNING" },
    devices: {},
    areas: {},
    ...overrides,
  }) as any;

const openView = async ({ narrow = false, hass = createHass(), statesLoaded = true } = {}) => {
  const host = new ContextHost();
  host.registry.setConnection({} as Connection);
  const entityStates = provideEntityStates(host, statesLoaded ? states : undefined);
  const hassContexts = provideHassContexts(host, hass);
  const view = new KNXExposeView();
  view.hass = hass;
  // the real localize: hass has none of the texts, like an older Home Assistant
  view.knx = { localize: (key, replace) => localize(hass, key, replace) } as KNX;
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
  result.host.setRegistry(registry);
  result.host.groups.setValue(exposeGroups("light.gone", "light.yaml", "light.disabled"));
  await result.view.updateComplete;
  return result;
};

describe("KNXExposeView missing entity", () => {
  afterEach(() => {
    document.body.replaceChildren();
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
    const { host, view, entityStates, row } = await openLoadedView();
    entityStates.set({ ...states, "light.gone": { state: "on" } });
    await view.updateComplete;
    expect(row("light.gone").missing).toBe(false);

    entityStates.set(states);
    await view.updateComplete;
    expect(row("light.gone").missing).toBe(true);

    host.setRegistry([...registry, { id: "2", entity_id: "light.gone" }]);
    await view.updateComplete;
    expect(row("light.gone").missing).toBe(false);
  });

  it("waits for the entity states", async () => {
    const { host, view, entityStates, row } = await openView({ statesLoaded: false });
    host.setRegistry(registry);
    host.groups.setValue(exposeGroups("light.gone"));
    await view.updateComplete;
    expect(row("light.gone").missing).toBe(false);

    entityStates.set(states);
    await view.updateComplete;
    expect(row("light.gone").missing).toBe(true);
  });

  it("waits for the entity registry and the start of Home Assistant", async () => {
    const { host, view, hassContexts, row } = await openView({
      hass: createHass({ config: { state: "STARTING" } }),
    });
    host.groups.setValue(exposeGroups("light.gone"));
    await view.updateComplete;
    expect(row("light.gone")).toMatchObject({ missing: false, friendly_name: "light.gone" });

    hassContexts.set(createHass());
    await view.updateComplete;
    expect(row("light.gone").missing).toBe(false); // registry not loaded

    host.setRegistry(registry);
    await view.updateComplete;
    expect(row("light.gone").missing).toBe(true);
  });
});
