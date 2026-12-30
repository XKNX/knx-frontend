import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "lit";
import type { TemplateResult } from "lit";

import { ConnectionSubscriptionController } from "@ha/data/connection-subscription-controller";
import type { HomeAssistant } from "@ha/types";

import { provideEntityStates } from "../../test/helpers/entity-states";
import { provideHassContexts } from "../../test/helpers/hass-contexts";
import type { KNX } from "../types/knx";
import type { KnxLocalizeKey } from "../localize/localize";
import { localize } from "../localize/localize";
import { getListSearch, setListSearch } from "../utils/list-search";

import { getConnectionStatus, KnxDashboard } from "./dashboard";

describe("getConnectionStatus", () => {
  it.each([
    ["loaded", undefined, "unavailable"],
    ["loaded", "unknown", "unavailable"],
    ["loaded", "unavailable", "disconnected"],
    ["loaded", "2026-09-24T10:00:00+00:00", "connected"],
    ["not_loaded", "2026-09-24T10:00:00+00:00", "unavailable"],
    ["setup_retry", undefined, "unavailable"],
  ] as const)("maps %s and %s to %s", (configState, sensorState, expected) => {
    expect(getConnectionStatus(configState, sensorState)).toBe(expected);
  });
});

const STATUS_TRANSLATIONS: Record<string, Record<string, string>> = {
  de: { connected: "Verbunden", disconnected: "Getrennt", address: "Adresse: {address}" },
  en: { connected: "Connected", disconnected: "Disconnected", address: "Address: {address}" },
};
const STATUS_PREFIX = "component.knx.config_panel.dashboard.status.";

const createDashboard = (language = "de", nameByUser = "My KNX gateway") => {
  const view = new KnxDashboard();
  view.hass = {
    language,
    config: { version: "2026.9.0" },
    auth: { data: { hassUrl: "http://localhost:8123" } },
    entities: {
      "sensor.connected_since": {
        entity_id: "sensor.connected_since",
        device_id: "interface_id",
        platform: "knx",
        translation_key: "connected_since",
      },
      "sensor.individual_address": {
        entity_id: "sensor.individual_address",
        device_id: "interface_id",
        platform: "knx",
        translation_key: "individual_address",
      },
    },
    devices: {
      interface_id: {
        id: "interface_id",
        identifiers: [["knx", "_entry_interface"]],
        name: "KNX Interface",
        name_by_user: nameByUser,
      },
    },
    localize: (key: string, replace?: Record<string, string>) =>
      key === "ui.panel.config.integrations.config_flow.open_documentation"
        ? "Open documentation"
        : key === "state.default.unavailable"
          ? "Shared unavailable"
          : key.startsWith(STATUS_PREFIX)
            ? STATUS_TRANSLATIONS[language][key.slice(STATUS_PREFIX.length)].replace(
                "{address}",
                replace?.address ?? "",
              )
            : key,
  } as unknown as HomeAssistant;
  view.knx = {
    config_entry: { entry_id: "entry", state: "loaded" },
    connectionInfo: { connected: true, current_address: "1.1.250" },
    projectInfo: null,
    localize: (key: KnxLocalizeKey, replace?: Record<string, string>) =>
      localize(view.hass, key, replace),
  } as unknown as KNX;
  return view;
};

const STATES = {
  "sensor.connected_since": { state: "2026-09-24T10:00:00+00:00" },
  "sensor.individual_address": { state: "1.1.250" },
};

/** Connects the dashboard to the entity states and Home Assistant contexts. It is not updated: the tests render it. */
const connect = (view: KnxDashboard) => {
  const host = document.createElement("div");
  const entityStates = provideEntityStates(host, STATES);
  provideHassContexts(host, view.hass);
  Reflect.set(view, "enableUpdating", () => undefined);
  host.append(view);
  document.body.append(host);
  return entityStates;
};

const renderDashboard = (view: KnxDashboard) => {
  if (!view.isConnected) {
    connect(view);
  }
  const host = document.createElement("div");
  render((view as unknown as { render: () => TemplateResult }).render(), host);
  return host;
};

const statusDetail = (host: HTMLElement) =>
  host.querySelector(".status-detail")?.textContent?.replace(/\s+/g, " ").trim();

describe("dashboard status details", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it.each([
    ["de", "My KNX gateway", "My KNX gateway · Adresse: 1.1.250"],
    ["de", "", "KNX Interface · Adresse: 1.1.250"],
    ["en", "", "KNX Interface · Address: 1.1.250"],
  ])("renders %s with interface name %s", (language, nameByUser, expected) => {
    const host = renderDashboard(createDashboard(language, nameByUser));
    expect(statusDetail(host)).toBe(expected);
    const link = host.querySelector<HTMLAnchorElement>(".status-detail a");
    expect(link?.getAttribute("href")).toBe("/config/devices/device/interface_id");
    expect(link?.textContent).toBe(nameByUser || "KNX Interface");
    expect(host.querySelectorAll(".status-detail a")).toHaveLength(1);
  });

  it("hides the address when the live sensor disconnects", () => {
    const view = createDashboard("en");
    const entityStates = connect(view);
    entityStates.set({ ...STATES, "sensor.connected_since": { state: "unavailable" } });
    const host = renderDashboard(view);
    expect(host.querySelector(".status-heading")?.textContent?.trim()).toBe("Disconnected");
    expect(host.querySelector(".address")).toBeNull();

    entityStates.set({ ...STATES, "sensor.connected_since": { state: "unknown" } });
    expect(renderDashboard(view).querySelector(".status-heading")?.textContent?.trim()).toBe(
      "Shared unavailable",
    );
  });

  it("hides an unavailable individual-address sensor", () => {
    const view = createDashboard("en");
    connect(view).set({ ...STATES, "sensor.individual_address": { state: "unavailable" } });
    expect(renderDashboard(view).querySelector(".address")).toBeNull();
  });

  it("keeps the interface link when the connection sensor is missing", () => {
    const view = createDashboard("en");
    delete view.hass.entities["sensor.connected_since"];
    const host = renderDashboard(view);
    expect(host.querySelector(".status-heading")?.textContent?.trim()).toBe("Shared unavailable");
    expect(statusDetail(host)).toBe("My KNX gateway");
    expect(host.querySelector(".address")).toBeNull();
  });

  it("shows no connection details before the interface device exists", () => {
    const view = createDashboard("en");
    view.hass.devices = {};
    const host = renderDashboard(view);
    expect(host.querySelector(".status-heading")?.textContent?.trim()).toBe("Shared unavailable");
    expect(host.querySelector(".status-detail")).toBeNull();
  });

  it("shows the documentation and native navigation links", () => {
    const host = renderDashboard(createDashboard());
    const docsButton = host.querySelector<HTMLElement & { href: string; target: string }>(
      'ha-icon-button[slot="toolbar-icon"]',
    );
    expect(docsButton?.href).toBe("https://www.home-assistant.io/integrations/knx");
    expect(docsButton?.target).toBe("_blank");
    expect(host.querySelector('ha-list-item-button[href="/knx/entities"]')).not.toBeNull();
  });
});

describe("dashboard actions", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("opens the ETS project upload dialog with hass and knx", () => {
    const view = createDashboard("en");
    (view as unknown as { _configEntryState: string })._configEntryState = "loaded";
    connect(view);
    let dialogEvent: CustomEvent | undefined;
    view.addEventListener("show-dialog", (event) => {
      dialogEvent = event as CustomEvent;
    });
    const host = document.createElement("div");
    render((view as unknown as { render: () => TemplateResult }).render(), host, { host: view });

    const uploadItem = [...host.querySelectorAll("ha-list-item-button:not([href])")].find((item) =>
      item.textContent?.includes("component.knx.config_panel.dashboard.project_upload.title"),
    );
    expect(uploadItem).toBeDefined();
    uploadItem!.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));

    expect(dialogEvent?.detail).toMatchObject({
      dialogTag: "knx-project-upload-dialog",
      dialogParams: { hass: view.hass, knx: view.knx },
    });
  });
});

it("clears the searches of the lists when shown", () => {
  setListSearch("entities", "kitchen");
  setListSearch("project-devices", "office");
  const dashboard = createDashboard();
  expect(getListSearch("entities")).toBe("kitchen");
  // connected below the contexts and not updated: a render needs the Home Assistant version
  connect(dashboard);
  expect(getListSearch("entities")).toBe("");
  expect(getListSearch("project-devices")).toBe("");
  dashboard.remove();
});

describe("dashboard config entry subscription", () => {
  it("unsubscribes on disconnect with a connection of the parent window", async () => {
    const unsubscribe = vi.fn();
    // A promise of another window is no `instanceof Promise` here.
    const foreignPromise = { then: (resolve: (value: unknown) => void) => resolve(unsubscribe) };
    const connection = { subscribeMessage: vi.fn(() => foreignPromise) };
    const addController = vi.spyOn(KnxDashboard.prototype, "addController");
    new KnxDashboard();
    const controller = addController.mock.calls
      .map(([added]) => added)
      .find((added) => added instanceof ConnectionSubscriptionController) as any;
    addController.mockRestore();
    controller._connection = connection;

    controller.hostConnected();
    expect(connection.subscribeMessage).toHaveBeenCalledOnce();
    controller.hostDisconnected();

    await vi.waitFor(() => expect(unsubscribe).toHaveBeenCalledOnce());
  });
});
