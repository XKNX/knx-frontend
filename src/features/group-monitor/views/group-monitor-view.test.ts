import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "lit";
import { connectToHassContexts } from "../../../../test/helpers/hass-contexts";
import { mockLocalize } from "../../../../test/helpers/localize";
import { TelegramRow } from "../types/telegram-row";
import { KNXGroupMonitor, migrateStoredColumns } from "./group-monitor-view";

vi.mock("@lit-labs/virtualizer", () => ({}));

const { navigateMock } = vi.hoisted(() => ({ navigateMock: vi.fn() }));
vi.mock("@ha/common/navigate", async (importOriginal) => ({
  ...(await importOriginal()),
  navigate: navigateMock,
}));

describe("KNXGroupMonitor", () => {
  let element: KNXGroupMonitor;
  let localize: ReturnType<typeof mockLocalize>;

  beforeEach(() => {
    vi.clearAllMocks();
    element = new KNXGroupMonitor();
    localize = mockLocalize(element);
    element.knx = {
      connectionInfo: { telegram_retention: 10 },
      projectInfo: null,
    } as any;
  });

  afterEach(() => {
    delete (window.parent as { customPanel?: HTMLElement }).customPanel;
    document.body.replaceChildren();
  });

  it("opens the ETS project upload dialog from the missing-project alert", () => {
    let dialogEvent: CustomEvent | undefined;
    element.addEventListener("show-dialog", (event) => {
      dialogEvent = event as CustomEvent;
    });
    const container = document.createElement("div");
    render((element as any).render(), container, { host: element });

    const uploadButton = container.querySelector("ha-alert ha-button") as HTMLElement | null;
    expect(uploadButton).not.toBeNull();
    uploadButton!.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));

    expect(dialogEvent?.detail).toMatchObject({
      dialogTag: "knx-project-upload-dialog",
      dialogParams: { knx: element.knx },
    });
  });

  it("dismisses the missing-project alert", () => {
    const container = document.createElement("div");
    render((element as any).render(), container, { host: element });

    const dismissButton = container.querySelector("ha-alert ha-icon-button") as HTMLElement | null;
    expect(dismissButton).not.toBeNull();
    dismissButton!.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    render((element as any).render(), container, { host: element });

    expect(container.querySelector("ha-alert")).toBeNull();
  });

  describe("cut-off notice", () => {
    const renderNotice = (narrow: boolean, scope: "recent" | "range") => {
      element.narrow = narrow;
      const contexts = {
        callWS: vi.fn(),
        locale: { language: "en", number_format: "language" } as any,
      };
      connectToHassContexts(element, contexts);
      (element.knx as any).projectInfo = {};
      const controller = (element as any).controller;
      vi.spyOn(controller, "historyCutOff", "get").mockReturnValue({
        scope,
        loaded: 25000,
        total: 51000,
        startMs: 0,
      });
      const container = document.createElement("div");
      render((element as any).render(), container, { host: element });
      return { controller, container, contexts };
    };

    it("offers to load older telegrams and to dismiss", () => {
      const { controller, container, contexts } = renderNotice(false, "recent");
      const load = vi.spyOn(controller, "loadOlderTelegrams").mockResolvedValue(undefined);
      const dismiss = vi.spyOn(controller, "dismissHistoryCutOff").mockReturnValue(undefined);

      expect(container.querySelector("ha-alert")!.textContent).toContain(
        "group_monitor_cut_off_recent",
      );
      expect(localize).toHaveBeenCalledWith("group_monitor_cut_off_recent", {
        loaded: "25,000",
        total: "51,000",
      });

      container.querySelector("ha-alert ha-button")!.dispatchEvent(new MouseEvent("click"));
      // the API consumed from the context - not `hass`
      expect(load.mock.calls[0][0]).toBe(contexts);
      expect(load).toHaveBeenCalledWith(contexts, 10);
      container.querySelector("ha-alert ha-icon-button")!.dispatchEvent(new MouseEvent("click"));
      expect(dismiss).toHaveBeenCalled();
    });

    it("has no load action for a time range and a short text when narrow", () => {
      const { container } = renderNotice(true, "range");

      const alert = container.querySelector("ha-alert")!;
      expect(alert.textContent).toContain("group_monitor_cut_off_short");
      expect(alert.querySelector("ha-button")).toBeNull();
    });
  });

  // The first load needs `callWS` and `connection`, which come from two contexts. This protects
  // both being there in `firstUpdated` and reaching the controller, without reading `hass`.
  it("sets up the controller with the API and the connection from the contexts", async () => {
    const contexts = { callWS: vi.fn(), connection: {} as any };
    connectToHassContexts(element, contexts);
    const setup = vi.spyOn((element as any).controller, "setup").mockResolvedValue(undefined);

    await element.firstUpdated();

    expect(setup).toHaveBeenCalledExactlyOnceWith(contexts, contexts, 10);
    expect(setup.mock.calls[0][0]).toBe(contexts);
    expect(setup.mock.calls[0][1]).toBe(contexts);
  });

  it("applies a selected time range with the configured retention", () => {
    const mockController = { applyTimeRangeFilter: vi.fn() };
    (element as any).controller = mockController;

    const api = { callWS: vi.fn() };
    connectToHassContexts(element, api);

    (element as any)._handleTimeRangeChanged({ detail: { startMs: 1000, endMs: 2000 } });

    expect(mockController.applyTimeRangeFilter).toHaveBeenCalledWith(api, 1000, 2000, 10);
    expect(mockController.applyTimeRangeFilter.mock.calls[0][0]).toBe(api);
  });

  it("releases the time-range filter when cleared", () => {
    const mockController = { clearTimeRangeFilter: vi.fn() };
    (element as any).controller = mockController;

    (element as any)._handleTimeRangeCleared();

    expect(mockController.clearTimeRangeFilter).toHaveBeenCalled();
  });

  it("pause button clears the absolute time range instead of toggling pause", async () => {
    const mockController = {
      hasAbsoluteTimeRange: true,
      clearTimeRangeFilter: vi.fn(),
      togglePause: vi.fn(),
    };
    (element as any).controller = mockController;

    await (element as any)._handlePauseToggle();

    expect(mockController.clearTimeRangeFilter).toHaveBeenCalled();
    expect(mockController.togglePause).not.toHaveBeenCalled();
  });

  it("pause button toggles pause normally without an absolute range", async () => {
    const mockController = {
      hasAbsoluteTimeRange: false,
      clearTimeRangeFilter: vi.fn(),
      togglePause: vi.fn(),
    };
    (element as any).controller = mockController;

    await (element as any)._handlePauseToggle();

    expect(mockController.togglePause).toHaveBeenCalled();
    expect(mockController.clearTimeRangeFilter).not.toHaveBeenCalled();
  });

  it("maps history warning codes to localized text", () => {
    expect((element as any)._historyWarningText("retention_clamped")).toBe(
      "component.knx.config_panel.group_monitor.time_range.retention_clamped",
    );
    expect((element as any)._historyWarningText("partial_load")).toBe(
      "component.knx.config_panel.group_monitor.time_range.partial",
    );
    expect((element as any)._historyWarningText(null)).toBeUndefined();
  });

  it("should clear telegrams when _handleClearRows is called", () => {
    const mockController = {
      clearTelegrams: vi.fn(),
    };
    (element as any).controller = mockController;

    (element as any)._handleClearRows();

    expect(mockController.clearTelegrams).toHaveBeenCalled();
  });

  it("merges DPT metadata with cross-filter counts", () => {
    element.knx = {
      dptMetadata: { "1.001": { name: "Switch" }, "5.001": { name: "Percent" } },
    } as any;

    const data = (element as any)._getDptFilterData({
      source: {},
      destination: {},
      direction: {},
      telegramtype: {},
      dpt: {
        "1.001": { id: "1.001", name: "", crossFilteredCount: 3 },
        unknown: { id: "unknown", name: "", crossFilteredCount: 2 },
      },
    });

    expect(data).toContainEqual({ id: "1.001", name: "Switch", crossFilteredCount: 3 });
    expect(data).toContainEqual({ id: "5.001", name: "Percent", crossFilteredCount: 0 });
    expect(data).toContainEqual({ id: "unknown", name: "", crossFilteredCount: 2 });
  });

  it("uses a telegram-provided DPT name when it has no metadata", () => {
    element.knx = { dptMetadata: {} } as any;

    const data = (element as any)._getDptFilterData({
      source: {},
      destination: {},
      direction: {},
      telegramtype: {},
      dpt: {
        "7.001": { id: "7.001", name: "DPT 7.001", crossFilteredCount: 1 },
      },
    });

    expect(data).toContainEqual({ id: "7.001", name: "DPT 7.001", crossFilteredCount: 1 });
  });

  it("uses cross-filter counts in every filter badge", () => {
    const item = { id: "1.1.1", name: "Switch", crossFilteredCount: 4 };
    const filterConfigs = [
      (element as any)._sourceFilterConfig("en"),
      (element as any)._destinationFilterConfig("en"),
      (element as any)._directionFilterConfig("en"),
      (element as any)._telegramTypeFilterConfig("en"),
      (element as any)._dptFilterConfig("en"),
    ];

    for (const config of filterConfigs) {
      expect(config.badgeField.mapper(item)).toBe("4");
    }
  });

  it("shows DPT identifiers, names, and the localized unknown label", () => {
    const config = (element as any)._dptFilterConfig("en");
    const known = { id: "1.001", name: "Switch", crossFilteredCount: 3 };
    const unknown = { id: "unknown", name: "", crossFilteredCount: 0 };

    expect(config.idField.mapper(known)).toBe("1.001");
    expect(config.primaryField.mapper(known)).toBe("1.001");
    expect(config.primaryField.mapper(unknown)).toBe("state.default.unknown");
    expect(config.secondaryField.mapper(known)).toBe("Switch");
  });

  describe("migrateStoredColumns", () => {
    it("inserts the offset column right after timestampIso for both layouts", () => {
      const migrated = migrateStoredColumns({
        wide: { columnOrder: ["timestampIso", "sourceAddress", "value"] },
        narrow: { columnOrder: ["sourceAddress", "timestampIso", "type"] },
      });

      expect(migrated?.wide?.columnOrder).toEqual([
        "timestampIso",
        "offset",
        "sourceAddress",
        "value",
      ]);
      expect(migrated?.narrow?.columnOrder).toEqual([
        "sourceAddress",
        "timestampIso",
        "offset",
        "type",
      ]);
    });

    it("preserves hiddenColumns while migrating the order", () => {
      const migrated = migrateStoredColumns({
        wide: { columnOrder: ["timestampIso", "value"], hiddenColumns: ["payload"] },
      });

      expect(migrated?.wide?.hiddenColumns).toEqual(["payload"]);
    });

    it("does not add offset again if it is already present", () => {
      const stored = { wide: { columnOrder: ["timestampIso", "offset", "sourceAddress"] } };

      const migrated = migrateStoredColumns(stored);

      // Unchanged input is returned by reference (no rewrite to storage).
      expect(migrated).toBe(stored);
    });

    it("leaves a column order without timestampIso untouched", () => {
      const stored = { wide: { columnOrder: ["sourceAddress", "value"] } };

      const migrated = migrateStoredColumns(stored);

      expect(migrated).toBe(stored);
    });

    it("is a no-op when nothing is stored", () => {
      expect(migrateStoredColumns(undefined)).toBeUndefined();
    });
  });

  it("sorts the time column by the exact time and keeps its text searchable", () => {
    const columns = (element as any)._columns(false, true, "en");
    expect(columns.timestampIso).toMatchObject({ sortable: true, valueColumn: "timestampMicros" });
    const searched = Object.entries<any>(columns)
      .filter(([, column]) => column.filterable)
      .map(([key, column]) => column.valueColumn ?? key);
    expect(searched).toContain("timestampIso");
    expect(searched).not.toContain("timestampMicros");
  });

  describe("actions column", () => {
    it("keeps the labeled actions column fixed at the end", () => {
      const columns = (element as any)._columns(false, true, "en");
      expect(columns.actions).toMatchObject({
        label: "ui.panel.config.generic.headers.actions",
        lastFixed: true,
        type: "overflow-menu",
      });
    });

    it("opens the automation editor from a row action", () => {
      const row = new TelegramRow({
        timestamp: "2026-09-06T12:00:00Z",
        source: "1.1.1",
        source_name: "",
        destination: "1/2/3",
        destination_name: "Ceiling Light",
        telegramtype: "GroupValueWrite",
        direction: "Incoming",
        payload: [1],
        dpt_main: null,
        dpt_sub: null,
        dpt_name: null,
        value: "On",
        unit: null,
      });
      const customPanel = document.createElement("div");
      let editorEvent: CustomEvent | undefined;
      customPanel.addEventListener("hass-automation-editor", (event) => {
        editorEvent = event as CustomEvent;
      });
      (window.parent as { customPanel?: HTMLElement }).customPanel = customPanel;
      const container = document.createElement("div");
      const columns = (element as any)._columns(false, true, "en");

      render(columns.actions.template(row), container, { host: element });
      const menu = container.querySelector("knx-icon-overflow-menu") as HTMLElement & {
        items: { action: () => void }[];
      };
      menu.items[0].action();

      expect(editorEvent?.detail.data).toMatchObject({
        alias: "KNX: 1/2/3 Ceiling Light",
        triggers: [{ trigger: "knx.telegram", options: { destination: ["1/2/3"] } }],
      });
    });

    it("offers a binary sensor for DPT 1 telegrams", () => {
      const row = new TelegramRow({
        timestamp: "2026-09-06T12:00:00Z",
        source: "1.1.1",
        source_name: "",
        destination: "1/2/3",
        destination_name: "",
        telegramtype: "GroupValueWrite",
        direction: "Incoming",
        payload: [1],
        dpt_main: 1,
        dpt_sub: 1,
        dpt_name: "Switch",
        value: "On",
        unit: null,
      });

      const items = (element as any)._telegramRowMenuItems(row);

      expect(items.map((item) => item.label)).toEqual([
        "ui.panel.config.automation.picker.add_automation",
        "component.knx.config_panel.common.create_binary_sensor",
      ]);
      items[1].action();
      expect(navigateMock).toHaveBeenCalledWith(
        "/knx/entities/create/binary_sensor?knx.ga_sensor.state=1/2/3",
      );
    });

    it("offers a sensor for numeric telegrams", () => {
      element.knx.dptMetadata = {
        "9.001": { dpt_class: "numeric" },
      } as any;
      const row = new TelegramRow({
        timestamp: "2026-09-06T12:00:00Z",
        source: "1.1.1",
        source_name: "",
        destination: "1/2/3",
        destination_name: "",
        telegramtype: "GroupValueWrite",
        direction: "Incoming",
        payload: [1],
        dpt_main: 9,
        dpt_sub: 1,
        dpt_name: "Temperature",
        value: "20",
        unit: "°C",
      });

      const items = (element as any)._telegramRowMenuItems(row);

      expect(items.map((item) => item.label)).toEqual([
        "ui.panel.config.automation.picker.add_automation",
        "component.knx.config_panel.common.create_sensor",
      ]);
      items[1].action();
      expect(navigateMock).toHaveBeenCalledWith(
        "/knx/entities/create/sensor?knx.ga_sensor.state=1/2/3&knx.ga_sensor.dpt=9.001",
      );
    });
  });
});
