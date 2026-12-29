import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "lit";
import type { TemplateResult } from "lit";

import { showAlertDialog, showConfirmationDialog } from "@ha/dialogs/generic/show-dialog-box";

import { connectToHassContexts } from "../../test/helpers/hass-contexts";
import { createMockHass } from "../../test/helpers/mock-hass";
import type { KnxLocalizeKey } from "../localize/localize";
import { localize } from "../localize/localize";
import { removeProjectFile } from "../services/websocket.service";
import type { KNX } from "../types/knx";
import type { KNXProjectInfo } from "../types/websocket";

import { KNXInfo } from "./info";

vi.mock("@ha/dialogs/generic/show-dialog-box", () => ({
  showAlertDialog: vi.fn(),
  showConfirmationDialog: vi.fn(),
}));
vi.mock("../services/websocket.service", () => ({ removeProjectFile: vi.fn() }));

const HASS_TRANSLATIONS: Record<string, string> = {
  "ui.common.delete": "Löschen",
  "ui.common.deleting_failed": "Löschen fehlgeschlagen",
  "ui.common.unknown_error": "Unbekannter Fehler",
  "component.knx.config_panel.info.project_data.name.label": "Project name",
  "component.knx.config_panel.info.project_data.last_modified.label": "Last modified",
  "component.knx.config_panel.info.project_data.tool_version.label": "Tool version",
  "component.knx.config_panel.info.project_data.xknxproject_version.label": "XKNXProject version",
};

const PROJECT_INFO: KNXProjectInfo = {
  name: "Einfamilienhaus Musterstraße 12",
  last_modified: "2026-09-14T18:42:12.4132414Z",
  tool_version: "6.1.5686.0",
  xknxproject_version: "3.9.0",
};

const renderInfo = (projectInfo: KNXProjectInfo | null) => {
  const view = new KNXInfo();
  view.hass = createMockHass({ translations: HASS_TRANSLATIONS });
  view.knx = {
    connectionInfo: {
      version: "3.20.0",
      connected: true,
      current_address: "1.1.250",
      telegram_backend: "sqlite",
      telegram_retention: null,
      telegram_max_count: null,
    },
    projectInfo,
    localize: (key: KnxLocalizeKey, replace?: Record<string, string>) =>
      localize(view.hass, key, replace),
  } as unknown as KNX;
  connectToHassContexts(view, view.hass);
  const host = document.createElement("div");
  render((view as unknown as { render: () => TemplateResult }).render(), host, { host: view });
  return Object.assign(host, { view });
};

afterEach(() => {
  document.body.replaceChildren();
});

const projectRows = (host: HTMLElement) =>
  Object.fromEntries(
    [...host.querySelectorAll(".knx-content .knx-content-row:not(.header)")].map((row) => [
      row.children[0]?.textContent?.trim(),
      row.children[1]?.textContent?.trim(),
    ]),
  );

describe("KNXInfo project data card", () => {
  it("shows the project data including the modification date", () => {
    const rows = projectRows(renderInfo(PROJECT_INFO));

    expect(rows).toEqual({
      "Project name": "Einfamilienhaus Musterstraße 12",
      "Last modified": "September 14, 2026 at 18:42",
      "Tool version": "6.1.5686.0",
      "XKNXProject version": "3.9.0",
    });
  });

  it("omits the modification date when the project has none", () => {
    const host = renderInfo({ ...PROJECT_INFO, last_modified: null });

    expect(Object.keys(projectRows(host))).toEqual([
      "Project name",
      "Tool version",
      "XKNXProject version",
    ]);
    expect(host.textContent).not.toContain("1970");
  });

  it("omits a modification date that cannot be parsed", () => {
    const host = renderInfo({ ...PROJECT_INFO, last_modified: "not a date" });

    expect(Object.keys(projectRows(host))).not.toContain("Last modified");
    expect(host.textContent).not.toContain("Invalid Date");
  });

  it("shows no project data card without a loaded project", () => {
    expect(renderInfo(null).querySelector(".knx-content")).toBeNull();
  });
});

describe("KNXInfo project deletion", () => {
  beforeEach(() => {
    vi.mocked(showAlertDialog).mockReset();
    vi.mocked(showConfirmationDialog).mockReset().mockResolvedValue(true);
    vi.mocked(removeProjectFile).mockReset();
  });

  const deleteProject = async () => {
    const host = renderInfo(PROJECT_INFO);
    const reload = vi.fn();
    host.view.addEventListener("knx-reload", reload);
    host
      .querySelector(".knx-button-row ha-button")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await vi.waitFor(() => expect(reload).toHaveBeenCalled());
    return host.view;
  };

  it.each([
    ["the error message", { code: "home_assistant_error", message: "Not allowed" }, "Not allowed"],
    ["the translated unknown error", {}, "Unbekannter Fehler"],
  ])("shows %s with a translated title when deleting fails", async (_, error, text) => {
    vi.mocked(removeProjectFile).mockRejectedValue(error);

    const view = await deleteProject();

    expect(showAlertDialog).toHaveBeenCalledWith(view, {
      title: "Löschen fehlgeschlagen",
      text,
    });
  });

  it("deletes the project without an alert", async () => {
    vi.mocked(removeProjectFile).mockResolvedValue(undefined);

    const view = await deleteProject();

    expect(showConfirmationDialog).toHaveBeenCalledWith(
      view,
      expect.objectContaining({ confirmText: "Löschen", destructive: true }),
    );
    expect(removeProjectFile).toHaveBeenCalledOnce();
    expect(showAlertDialog).not.toHaveBeenCalled();
  });
});
