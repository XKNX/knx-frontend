import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "lit";
import type { HomeAssistant } from "@ha/types";
import { fireEvent } from "@ha/common/dom/fire_event";
import type { KnxTabsSubpageData } from "../layouts/knx-tabs-subpage-data";
import type { KNX } from "../types/knx";
import type {
  CommunicationObject,
  GroupAddress,
  KNXProject,
  TelegramDict,
} from "../types/websocket";
import { KNXProjectView } from "./project_view";

/** Renders a disconnected project page to exercise consumer event wiring without backend startup. */
const drawDevices = () => {
  const project: KNXProject = {
    info: { name: "Test", last_modified: "", tool_version: "", xknxproject_version: "3.9.0" },
    group_addresses: {},
    group_ranges: {},
    devices: {},
    communication_objects: {},
  };
  const view = new KNXProjectView();
  view.hass = { localize: (key: string) => key, language: "en" } as HomeAssistant;
  view.knx = { projectInfo: project.info, localize: (key: string) => key, dptMetadata: {} } as KNX;
  view.route = { prefix: "/knx", path: "/project" };
  view.narrow = false;
  Reflect.set(view, "_projectData", project);
  // Direct rendering skips the lifecycle that enables HA's storage setter; keep mode local here.
  Object.defineProperty(view, "_viewMode", { value: "devices", writable: true });
  const host = view.attachShadow({ mode: "open" });
  const update = () => render(view["render"](), host, { host: view });
  update();
  return { view, host, update };
};

afterEach(() => {
  delete (window.parent as { customPanel?: HTMLElement }).customPanel;
});

describe("KNXProjectView", () => {
  it("keeps the shell's filter visibility synchronized across project rerenders", () => {
    const { host, update } = drawDevices();
    const shell = host.querySelector<KnxTabsSubpageData>("knx-tabs-subpage-data");
    expect(shell).not.toBeNull();
    for (const value of [true, false, true]) {
      fireEvent(shell!, "show-filters-changed", { value });
      update();
      expect(shell!.showFilters).toBe(value);
    }
  });

  it("clears device filters through the shell without clearing search or closing filters", () => {
    const { view, host, update } = drawDevices();
    Reflect.set(view, "_devicesSearchText", "Kitchen");
    Reflect.set(view, "_devicesFilterDpt", ["1.001"]);
    Reflect.set(view, "_devicesFilterLine", ["1.1"]);
    Reflect.set(view, "_devicesShowFilters", true);
    update();
    const shell = host.querySelector<KnxTabsSubpageData>("knx-tabs-subpage-data");
    expect(shell).not.toBeNull();
    expect(shell!.filters).toBe(2);
    fireEvent(shell!, "clear-filter");
    update();
    const devices = host.querySelector("knx-project-devices-view")!;
    expect(devices.filterDpt).toEqual([]);
    expect(devices.filterLocation).toEqual([]);
    expect(devices.filterLine).toEqual([]);
    expect(devices.searchText).toBe("Kitchen");
    expect(shell!.filters).toBe(0);
    expect(shell!.showFilters).toBe(true);
  });

  it("retains device search and filter state when switching to the table and back", () => {
    const { view, host, update } = drawDevices();
    Reflect.set(view, "_devicesSearchText", "Kitchen");
    Reflect.set(view, "_devicesFilterLine", ["1.1"]);
    Reflect.set(view, "_devicesShowFilters", true);
    update();
    host
      .querySelector("ha-button-toggle-group")!
      .dispatchEvent(new CustomEvent("value-changed", { detail: { value: "group_addresses" } }));
    update();
    expect(host.querySelector("hass-tabs-subpage-data-table")).not.toBeNull();
    host
      .querySelector("ha-button-toggle-group")!
      .dispatchEvent(new CustomEvent("value-changed", { detail: { value: "devices" } }));
    update();
    const shell = host.querySelector<KnxTabsSubpageData>("knx-tabs-subpage-data");
    expect(shell).not.toBeNull();
    expect(shell!.showFilters).toBe(true);
    const devices = host.querySelector("knx-project-devices-view")!;
    expect(devices.searchText).toBe("Kitchen");
    expect(devices.filterLine).toEqual(["1.1"]);
  });

  it("uses the same search label for devices and group addresses", () => {
    const { host, update } = drawDevices();
    const devicesSearch = host.querySelector<HTMLElement & { placeholder: string }>(
      "ha-input-search",
    )!.placeholder;
    host
      .querySelector("ha-button-toggle-group")!
      .dispatchEvent(new CustomEvent("value-changed", { detail: { value: "group_addresses" } }));
    update();
    const tableSearch = host.querySelector<HTMLElement & { searchLabel: string }>(
      "hass-tabs-subpage-data-table",
    )!.searchLabel;

    expect(devicesSearch).toBe("ui.components.data-table.search");
    expect(tableSearch).toBe(devicesSearch);
  });

  it("reads search from the listening control and clears missing input values", () => {
    const { host, update } = drawDevices();
    const search = host.querySelector("ha-input-search")!;
    const inner = document.createElement("input");
    inner.value = "Other target";
    search.value = "Kitchen";
    const event = new Event("input");
    Object.defineProperty(event, "target", { value: inner });
    search.dispatchEvent(event);
    update();
    expect(host.querySelector("knx-project-devices-view")!.searchText).toBe("Kitchen");

    Object.defineProperty(search, "value", { value: undefined, writable: true });
    search.dispatchEvent(new Event("input"));
    update();
    expect(host.querySelector("knx-project-devices-view")!.searchText).toBe("");
  });

  it("opens the automation editor from a group-address action", () => {
    const element = new KNXProjectView();
    element.hass = { localize: vi.fn((key) => key) } as any;
    element.knx = { localize: vi.fn((key) => key) } as any;
    const groupAddress: GroupAddress = {
      name: "Ceiling Light",
      identifier: "ga-1",
      raw_address: 2563,
      address: "1/2/3",
      project_uid: 1,
      dpt: null,
      communication_object_ids: [],
      description: "",
      comment: "",
    };
    const customPanel = document.createElement("div");
    let editorEvent: CustomEvent | undefined;
    customPanel.addEventListener("hass-automation-editor", (event) => {
      editorEvent = event as CustomEvent;
    });
    (window.parent as { customPanel?: HTMLElement }).customPanel = customPanel;
    const container = document.createElement("div");

    const columns = (element as any)._columns(false, "en");
    render(columns.actions.template(groupAddress), container, { host: element });
    const menu = container.querySelector("knx-icon-overflow-menu") as HTMLElement & {
      items: { action: () => void }[];
    };
    menu.items[1].action();

    expect(editorEvent?.detail.data).toMatchObject({
      alias: "KNX: 1/2/3 Ceiling Light",
      triggers: [{ trigger: "knx.telegram", options: { destination: ["1/2/3"] } }],
    });
  });

  describe("narrow layout", () => {
    const columnsFor = (narrow: boolean) => {
      const element = new KNXProjectView();
      element.hass = { localize: (key: string) => key } as HomeAssistant;
      element.knx = { localize: (key: string) => key } as KNX;
      return { element, columns: element["_columns"](narrow, "en") };
    };
    const defaultColumns = (narrow: boolean) =>
      Object.entries(columnsFor(narrow).columns)
        .filter(([, column]) => !column.hidden && !column.defaultHidden)
        .filter(([, column]) => !narrow || column.showNarrow)
        .map(([key]) => key);

    it("shows the row menu by default next to address, name and last value", () => {
      expect(defaultColumns(true)).toEqual(["address", "name", "lastValue", "actions"]);
    });

    it("fits the default columns on a phone screen", () => {
      const { columns } = columnsFor(true);
      // fixed width of an "overflow-menu" cell in ha-data-table
      const menuWidth = 64;
      const width = ["address", "name", "lastValue"]
        .map((key) => parseFloat(columns[key].minWidth!))
        .reduce((sum, minWidth) => sum + minWidth, menuWidth);
      expect(width).toBeLessThanOrEqual(360);
    });

    it("keeps the columns and widths of the wide layout", () => {
      const { columns } = columnsFor(false);
      expect(defaultColumns(false)).toEqual([
        "address",
        "name",
        "dpt_raw",
        "lastValue",
        "updated",
        "related",
        "actions",
      ]);
      expect(columns.name.minWidth).toBeUndefined();
      expect(columns.lastValue.minWidth).toBeUndefined();
    });

    it("renders the row menu as a button for the shared dropdown", () => {
      const { element, columns } = columnsFor(true);
      const container = document.createElement("div");
      const row = { address: "1/2/3", name: "Ceiling Light", dpt: null } as Parameters<
        NonNullable<typeof columns.actions.template>
      >[0];
      render(columns.actions.template!(row), container, { host: element });
      const menu = container.querySelector("knx-icon-overflow-menu")!;

      expect(menu.narrow).toBe(true);
      expect(menu.shared).toBe(true);
      expect(menu.items.map((item) => item.label)).toEqual([
        "component.knx.config_panel.project.group_addresses.view_telegrams",
        "ui.panel.config.automation.picker.add_automation",
      ]);
    });
  });

  it("rebuilds the table rows when a telegram arrives, so the last value is not stale", () => {
    const view = new KNXProjectView();
    const groupAddress: GroupAddress = {
      name: "Ceiling Light",
      identifier: "ga-1",
      raw_address: 2563,
      address: "1/2/3",
      project_uid: 1,
      dpt: null,
      communication_object_ids: [],
      description: "",
      comment: "",
    };
    const telegram = { destination: "1/2/3", value: 42, timestamp: "2026-10-13T09:00:00+02:00" };
    const getRows = (lastTelegrams: Record<string, any>) =>
      (view as any)._getRows([], { "ga-1": groupAddress }, null, null, lastTelegrams);

    const before = getRows({});
    expect(before[0].last_telegram).toBeUndefined();
    // the data table only re-renders rows on a new `data` array
    const after = getRows({ "1/2/3": telegram });
    expect(after).not.toBe(before);
    expect(after[0].last_telegram).toBe(telegram);
  });

  describe("read value action", () => {
    const flags = {
      read: false,
      write: true,
      communication: true,
      transmit: false,
      update: false,
      readOnInit: false,
    };
    const comObject = (read: boolean): CommunicationObject => ({
      name: "CO",
      number: 1,
      text: "Switch",
      function_text: "",
      description: "",
      device_address: "1.1.1",
      device_application: null,
      module: null,
      channel: null,
      dpts: [],
      object_size: "1 Bit",
      group_address_links: ["ga-1"],
      flags: { ...flags, read },
    });
    const groupAddress: GroupAddress = {
      name: "Ceiling Light",
      identifier: "ga-1",
      raw_address: 2563,
      address: "1/2/3",
      project_uid: 1,
      dpt: null,
      communication_object_ids: ["co-1", "co-2"],
      description: "",
      comment: "",
    };

    const menuItems = (communicationObjects: Record<string, CommunicationObject>) => {
      const element = new KNXProjectView();
      const callService = vi.fn();
      element.hass = { localize: vi.fn((key) => key), callService } as any;
      element.knx = { localize: vi.fn((key) => key) } as any;
      Reflect.set(element, "_projectData", {
        info: { name: "Test", last_modified: "", tool_version: "", xknxproject_version: "3.9.0" },
        group_addresses: { "ga-1": groupAddress },
        group_ranges: {},
        devices: {},
        communication_objects: communicationObjects,
      } satisfies KNXProject);
      const container = document.createElement("div");
      const columns = (element as any)._columns(false, "en");
      render(columns.actions.template(groupAddress), container, { host: element });
      const menu = container.querySelector("knx-icon-overflow-menu") as HTMLElement & {
        items: { label: string; action: () => void }[];
      };
      return { items: menu.items, callService };
    };

    it("sends a read request when a linked object has the read flag set", () => {
      const { items, callService } = menuItems({
        "co-1": comObject(false),
        "co-2": comObject(true),
      });
      const readItem = items.find(
        (item) => item.label === "component.knx.config_panel.common.read_value",
      );
      expect(readItem).toBeDefined();
      readItem!.action();
      expect(callService).toHaveBeenCalledWith("knx", "read", { address: "1/2/3" });
    });

    it("is hidden when no linked object has the read flag set", () => {
      const { items } = menuItems({ "co-1": comObject(false), "co-2": comObject(false) });
      expect(items.map((item) => item.label)).not.toContain(
        "component.knx.config_panel.common.read_value",
      );
    });
  });
});

describe("KNXProjectView telegram tracking", () => {
  const telegram = (overrides: Partial<TelegramDict>): TelegramDict => ({
    destination: "1/2/3",
    destination_name: "Test GA",
    direction: "Incoming",
    dpt_main: 1,
    dpt_sub: 1,
    dpt_name: "DPT-1.001",
    source: "1.1.1",
    source_name: "Sensor",
    payload: 1,
    telegramtype: "GroupValueWrite",
    timestamp: "2025-01-01T10:00:00.000000+00:00",
    unit: null,
    value: true,
    ...overrides,
  });

  it("stores telegrams that carry a value", () => {
    const { view } = drawDevices();
    const write = telegram({});
    view["telegram_callback"](write);
    expect(view["_lastTelegrams"]).toEqual({ "1/2/3": write });
  });

  it("ignores GroupValueRead telegrams so the last received value and time are kept", () => {
    const { view } = drawDevices();
    const write = telegram({});
    view["telegram_callback"](write);
    view["telegram_callback"](
      telegram({
        telegramtype: "GroupValueRead",
        payload: null,
        value: null,
        source: "0.0.1",
        source_name: "Home Assistant",
        timestamp: "2025-01-01T12:00:00.000000+00:00",
      }),
    );
    expect(view["_lastTelegrams"]).toEqual({ "1/2/3": write });
  });
});
