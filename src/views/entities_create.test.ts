import { afterEach, describe, expect, it, vi } from "vitest";

import { showConfirmationDialog } from "@ha/dialogs/generic/show-dialog-box";
import { nextRender } from "@ha/common/util/render-status";
import type { KNX } from "../types/knx";

import { createEntity } from "../services/websocket.service";
import { takeCreatedEntity } from "../utils/created-entity";
import { exitFlow } from "../utils/navigation";
import { KNXCreateEntity } from "./entities_create";

vi.mock("@ha/dialogs/generic/show-dialog-box", () => ({ showConfirmationDialog: vi.fn() }));
vi.mock(import("../services/websocket.service"), async (importOriginal) => ({
  ...(await importOriginal()),
  createEntity: vi.fn(),
}));
vi.mock("../utils/navigation", () => ({
  exitFlow: vi.fn(),
  navigateInFlow: vi.fn(),
  navigateToError: vi.fn(),
}));

// A disconnected editor: its render needs the schema load task, which the YAML mode
// toggle does not. Lit defers updates until first connected, so `updateComplete` stays
// pending and the editor focus after a switch is left to the real page.
const createEditor = () => {
  const editor = new KNXCreateEntity();
  editor.knx = { localize: (key: string) => key } as unknown as KNX;
  return editor;
};

const ctrlShift = (key: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent("keydown", { key, ctrlKey: true, shiftKey: true, bubbles: true, ...init });

// the shortcut handler blurs the focused field and waits a render before toggling
const settled = async () => {
  await nextRender();
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
};

describe("KNXCreateEntity YAML mode shortcut", () => {
  afterEach(() => {
    vi.mocked(showConfirmationDialog).mockReset();
  });

  it("binds Ctrl/Cmd+Shift+Y to the mode toggle", async () => {
    const editor = createEditor();
    const shortcuts = (editor as any).supportedShortcutsInInput();
    expect(Object.keys(shortcuts)).toEqual(["Y"]);

    shortcuts.Y();
    await settled();
    expect((editor as any)._mode).toBe("yaml");

    shortcuts.Y();
    await settled();
    expect((editor as any)._mode).toBe("gui");
  });

  it("toggles from a window keydown, also while an input is focused", async () => {
    const editor = createEditor();
    editor.addKeyboardShortcuts();
    try {
      const input = document.createElement("input");
      document.body.appendChild(input);
      input.focus();

      window.dispatchEvent(ctrlShift("Y"));
      await settled();
      expect((editor as any)._mode).toBe("yaml");
      // the pending input is blurred so its value is committed before the form goes away
      expect(document.activeElement).not.toBe(input);

      // without shift, or with alt, it is somebody else's shortcut
      window.dispatchEvent(ctrlShift("y", { shiftKey: false }));
      window.dispatchEvent(ctrlShift("Y", { altKey: true }));
      await settled();
      expect((editor as any)._mode).toBe("yaml");
      input.remove();
    } finally {
      editor.removeKeyboardShortcuts();
    }
  });

  it("keeps the YAML editor when discarding invalid YAML is declined", async () => {
    const editor = createEditor();
    (editor as any)._mode = "yaml";
    (editor as any)._yamlErrors = "bad indentation";
    vi.mocked(showConfirmationDialog).mockResolvedValue(false);

    (editor as any).supportedShortcutsInInput().Y();
    await settled();
    expect((editor as any)._mode).toBe("yaml");
    expect((editor as any)._yamlErrors).toBe("bad indentation");

    vi.mocked(showConfirmationDialog).mockResolvedValue(true);
    (editor as any).supportedShortcutsInInput().Y();
    await settled();
    expect((editor as any)._mode).toBe("gui");
    expect((editor as any)._yamlErrors).toBeUndefined();
  });
});

describe("KNXCreateEntity registry options", () => {
  const sent = (entity: Record<string, unknown>, registry?: Record<string, unknown>) => {
    const view = new KNXCreateEntity();
    Reflect.set(view, "_config", { entity, knx: {}, ...(registry && { registry }) });
    return view["_newEntityData"]().registry;
  };
  const namedAfterDevice = { device_info: "knx_device", name: "" };

  it("sends no area for an entity named after its device - it takes the device's area", () => {
    const registry = { area: { area_from_space: "room" } };
    expect(sent({ device_info: null, name: "Light" }, registry)).toEqual(registry);
    expect(sent({ device_info: "knx_device", name: "Light" }, registry)).toEqual(registry);
    expect(sent(namedAfterDevice, registry)).toEqual({});
    expect(sent(namedAfterDevice)).toBeUndefined();
  });

  it("keeps the device class of an entity taking the area of its device", () => {
    const registry = { area: { area_id: "kitchen" }, device_class: "window" };
    expect(sent(namedAfterDevice, registry)).toEqual({ device_class: "window" });
    // the form keeps the area - it applies again once the entity has a name
    expect(registry.area).toEqual({ area_id: "kitchen" });
  });

  it("keeps the registry options changed in the config", () => {
    const view = new KNXCreateEntity();
    Reflect.set(view, "_updateDirtyState", vi.fn());
    const change = (value: Record<string, unknown>) =>
      view["_registryChanged"](new CustomEvent("knx-form-config-changed", { detail: { value } }));

    // an untouched form has no config yet
    change({ device_class: "outlet" });
    expect(view["_config"]).toEqual({ entity: {}, knx: {}, registry: { device_class: "outlet" } });
    change({ area: { area_id: "kitchen" } });
    expect(view["_config"]!.registry).toEqual({ area: { area_id: "kitchen" } });
    change({});
    expect(view["_config"]).toEqual({ entity: {}, knx: {} });
    expect(view["_updateDirtyState"]).toHaveBeenCalledTimes(3);
  });
});

describe("KNXCreateEntity after creating an entity", () => {
  const create = async (exitTo: string) => {
    vi.mocked(createEntity).mockResolvedValue({ success: true, entity_id: "light.kitchen" });
    vi.mocked(exitFlow).mockImplementation(async () => {
      window.history.replaceState(null, "", exitTo);
    });
    const moreInfo = vi.fn();
    window.addEventListener("hass-more-info", moreInfo);
    const view = new KNXCreateEntity();
    Reflect.set(view, "entityPlatform", "light");
    Reflect.set(view, "_config", { entity: { name: "Kitchen" }, knx: {} });
    view["_entityCreate"](new Event("click"));
    await settled();
    window.removeEventListener("hass-more-info", moreInfo);
    expect(exitFlow).toHaveBeenCalledWith("/knx/entities/view");
    expect(moreInfo).not.toHaveBeenCalled();
  };

  afterEach(() => {
    vi.mocked(createEntity).mockReset();
    vi.mocked(exitFlow).mockReset();
    window.history.replaceState(null, "", "/");
  });

  it("hands the entity over to the entities list", async () => {
    await create("/knx/entities/view");
    expect(takeCreatedEntity()).toBe("light.kitchen");
  });

  it("hands nothing over when the flow is left to another page", async () => {
    await create("/knx/entities/suggestions");
    expect(takeCreatedEntity()).toBeUndefined();
  });
});
