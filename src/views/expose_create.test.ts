import { render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { showConfirmationDialog } from "@ha/dialogs/generic/show-dialog-box";
import { nextRender } from "@ha/common/util/render-status";

import { KNXCreateExpose } from "./expose_create";
import { mockLocalize } from "../../test/helpers/localize";

vi.mock("@ha/dialogs/generic/show-dialog-box", () => ({ showConfirmationDialog: vi.fn() }));

// A disconnected editor: its render needs the entity and config load tasks, which the YAML mode
// toggle does not. Lit defers updates until first connected, so `updateComplete` stays
// pending and the editor focus after a switch is left to the real page.
const createEditor = () => {
  const editor = new KNXCreateExpose();
  mockLocalize(editor);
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

describe("KNXCreateExpose YAML mode shortcut", () => {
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

describe("KNXCreateExpose missing entity", () => {
  // `stateObj` like the editor gets it: undefined without a state, null while states load.
  // `registryEntry`: null without an entry, undefined while it loads
  const renderAlert = (stateObj: unknown, registryEntry: unknown) => {
    const editor = createEditor();
    // assigned like the context delivers it: the field keeps the state of its config
    (editor as any)._configState = { config: { state: "RUNNING" } };
    (editor as any)._entityId = "light.gone";
    (editor as any)._stateObj = stateObj;
    (editor as any)._registryEntries.entries =
      registryEntry === undefined ? {} : { "light.gone": registryEntry };
    const container = document.createElement("div");
    render((editor as any)._renderMissingEntityAlert(), container);
    return container.querySelector("ha-alert");
  };

  it("warns if the entity does not exist", () => {
    const alert = renderAlert(undefined, null)!;
    expect(alert.getAttribute("alert-type")).toBe("warning");
    expect(alert.textContent).toContain("expose_entity_missing_description");
  });

  it("shows no warning for an entity with a state or a registry entry", () => {
    expect(renderAlert({ state: "on" }, null)).toBeNull();
    expect(renderAlert(undefined, { entity_id: "light.gone", disabled_by: "user" })).toBeNull();
  });

  it("shows no warning while the states or the registry entry are loading", () => {
    expect(renderAlert(null, null)).toBeNull();
    expect(renderAlert(undefined, undefined)).toBeNull();
  });
});
