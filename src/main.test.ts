import { beforeAll, describe, expect, it, vi } from "vitest";
import { ContextEvent } from "@lit/context";
import type { PropertyValues } from "lit";

import type { HomeAssistant } from "@ha/types";
import { applyThemesOnElement } from "@ha/common/dom/apply_themes_on_element";
import { narrowViewportContext } from "@ha/data/context";
import { clearBrandsTokenRefresh, fetchAndScheduleBrandsAccessToken } from "@ha/util/brands-url";
import type * as BrandsUrl from "@ha/util/brands-url";

import type { KNX } from "./types/knx";
import "./main";

vi.mock("@ha/util/brands-url", async (importOriginal) => ({
  ...(await importOriginal<typeof BrandsUrl>()),
  clearBrandsTokenRefresh: vi.fn(),
  fetchAndScheduleBrandsAccessToken: vi.fn(),
}));
vi.mock("@ha/common/dom/media_query", () => ({ listenMediaQuery: vi.fn() }));
vi.mock("@ha/common/dom/apply_themes_on_element", () => ({ applyThemesOnElement: vi.fn() }));
vi.mock("@ha/resources/append-ha-style", () => ({}));
vi.mock("@ha/common/util/compute_rtl", () => ({
  computeRTL: vi.fn(),
  computeDirectionStyles: vi.fn(),
}));
vi.mock("@ha/dialogs/make-dialog-manager", () => ({ makeDialogManager: vi.fn() }));

describe("KNX brand token", () => {
  beforeAll(() => {
    vi.spyOn(window, "focus").mockReturnValue(undefined);
  });

  it.each([
    [true, true],
    [true, false],
    [false, true],
  ])("handles connected=%s and tokenChanged=%s", async (connected, tokenChanged) => {
    vi.mocked(fetchAndScheduleBrandsAccessToken).mockResolvedValue(tokenChanged);
    vi.mocked(clearBrandsTokenRefresh).mockClear();

    const view = document.createElement("knx-frontend");
    view.hass = {
      language: "en",
      translationMetadata: { translations: {} },
      callWS: vi.fn(),
    } as unknown as HomeAssistant;
    view.knx = {} as KNX;
    Object.defineProperty(view, "isConnected", { value: connected });
    const lifecycle = view as unknown as Record<string, () => void>;
    vi.spyOn(lifecycle, "hassConnected").mockReturnValue(undefined);
    const updateHass = vi.spyOn(lifecycle, "_updateHass").mockReturnValue(undefined);
    (view as unknown as { _translationsLoaded: boolean })._translationsLoaded = true;

    await (
      view as unknown as { firstUpdated: (props: Map<string, unknown>) => Promise<void> }
    ).firstUpdated(new Map());

    expect(fetchAndScheduleBrandsAccessToken).toHaveBeenCalledWith(view.hass.callWS);
    expect(updateHass).toHaveBeenCalledTimes(connected && tokenChanged ? 1 : 0);
    expect(clearBrandsTokenRefresh).toHaveBeenCalledTimes(connected ? 0 : 1);
  });

  it("clears the refresh timer when the panel disconnects", () => {
    vi.mocked(clearBrandsTokenRefresh).mockClear();
    document.createElement("knx-frontend").disconnectedCallback();
    expect(clearBrandsTokenRefresh).toHaveBeenCalledOnce();
  });
});

describe("KNX viewport context", () => {
  it("publishes viewport changes to descendants and ignores unrelated updates", () => {
    const view = document.createElement("knx-frontend");
    const child = document.createElement("div");
    view.append(child);
    const received = vi.fn();
    child.dispatchEvent(new ContextEvent(narrowViewportContext, child, received, true));
    expect(received).toHaveBeenLastCalledWith(false, expect.any(Function));

    for (const narrow of [true, false]) {
      const changes: PropertyValues<typeof view> = new Map();
      changes.set("narrow", view.narrow);
      view.narrow = narrow;
      view["willUpdate"](changes);
      expect(received).toHaveBeenLastCalledWith(narrow, expect.any(Function));
    }
    expect(received).toHaveBeenCalledTimes(3);
    view.narrow = true;
    const changes: PropertyValues<typeof view> = new Map();
    changes.set("route", view.route);
    view["willUpdate"](changes);
    expect(received).toHaveBeenCalledTimes(3);
    received.mock.calls[0][1]();
  });
});

describe("KNX dialog hass", () => {
  it("forwards hass updates to elements registered with provideHass", () => {
    const view = document.createElement("knx-frontend");
    vi.spyOn(view as unknown as Record<string, () => void>, "_updateHass").mockReturnValue(
      undefined,
    );
    const initialHass = { language: "en" } as unknown as HomeAssistant;
    view.hass = initialHass;
    const dialog = document.createElement("div") as HTMLElement & { hass?: HomeAssistant };
    view.provideHass(dialog);
    expect(dialog.hass).toBe(initialHass);

    const updatedHass = { language: "de" } as unknown as HomeAssistant;
    const changes: PropertyValues<typeof view> = new Map();
    changes.set("hass", initialHass);
    view.hass = updatedHass;
    view["willUpdate"](changes);
    expect(dialog.hass).toBe(updatedHass);
  });
});

describe("KNX theme", () => {
  it("follows theme changes of hass while the panel is open", () => {
    vi.mocked(applyThemesOnElement).mockClear();
    const view = document.createElement("knx-frontend");
    vi.spyOn(view as unknown as Record<string, () => void>, "_updateHass").mockReturnValue(
      undefined,
    );
    const parent = document.createElement("div");
    parent.append(view);
    const update = (hass: Partial<HomeAssistant>) => {
      const changes: PropertyValues<typeof view> = new Map();
      changes.set("hass", view.hass);
      view.hass = hass as HomeAssistant;
      view["willUpdate"](changes);
    };
    const themes = { default_theme: "default", darkMode: false } as HomeAssistant["themes"];
    const darkThemes = { ...themes, darkMode: true };

    update({ themes });
    expect(view.hasAttribute("dark-mode")).toBe(false);
    expect(applyThemesOnElement).not.toHaveBeenCalled();

    update({ themes: darkThemes });
    expect(view.hasAttribute("dark-mode")).toBe(true);
    expect(applyThemesOnElement).toHaveBeenLastCalledWith(parent, darkThemes, "default", {
      dark: true,
    });

    // hass updates without a theme change
    update({ themes: darkThemes, language: "de" });
    expect(applyThemesOnElement).toHaveBeenCalledTimes(1);

    update({ themes });
    expect(view.hasAttribute("dark-mode")).toBe(false);
    expect(applyThemesOnElement).toHaveBeenCalledTimes(2);
  });
});

describe("KNX translations", () => {
  const createView = () => {
    const view = document.createElement("knx-frontend");
    vi.spyOn(view as unknown as Record<string, () => void>, "_updateHass").mockReturnValue(
      undefined,
    );
    const loadFragmentTranslation = vi.fn().mockResolvedValue(undefined);
    const loadBackendTranslation = vi.fn().mockResolvedValue(undefined);
    const hassFor = (language: string) =>
      ({ language, loadFragmentTranslation, loadBackendTranslation }) as unknown as HomeAssistant;
    const update = (hass: HomeAssistant) => {
      const changes: PropertyValues<typeof view> = new Map();
      changes.set("hass", view.hass);
      view.hass = hass;
      view["willUpdate"](changes);
    };
    view.knx = { supportedPlatforms: ["light"] } as unknown as KNX;
    return { view, hassFor, update, loadFragmentTranslation, loadBackendTranslation };
  };

  // Home Assistant does not refetch the translations a panel requested after a language
  // change. Without a reload the panel shows raw keys until the page is reloaded.
  it("requests the translations again when the language changes", async () => {
    const { view, hassFor, update, loadFragmentTranslation, loadBackendTranslation } = createView();
    update(hassFor("en"));
    await view["_loadTranslations"]();
    expect(loadFragmentTranslation).toHaveBeenCalledTimes(1);
    const backendRequests = loadBackendTranslation.mock.calls.length;

    update(hassFor("en"));
    expect(loadFragmentTranslation).toHaveBeenCalledTimes(1);

    update(hassFor("de"));
    expect(loadFragmentTranslation).toHaveBeenCalledTimes(2);
    expect(loadBackendTranslation).toHaveBeenCalledTimes(backendRequests * 2);
    expect(loadBackendTranslation).toHaveBeenLastCalledWith("selector", ["light"], false);

    // the same language again does not reload
    update(hassFor("de"));
    expect(loadFragmentTranslation).toHaveBeenCalledTimes(2);
  });

  // Exposes are named by the title of their domain, which can be any integration - eg.
  // `input_boolean`. With titles of the KNX platforms only, the list shows raw domain names.
  it("requests the titles of all loaded integrations", async () => {
    const { view, hassFor, update, loadBackendTranslation } = createView();
    update(hassFor("en"));
    await view["_loadTranslations"]();

    expect(loadBackendTranslation).toHaveBeenCalledWith("title");
  });

  it("does not request translations for a language change before the first load", () => {
    const { hassFor, update, loadFragmentTranslation } = createView();
    update(hassFor("en"));
    update(hassFor("de"));
    expect(loadFragmentTranslation).not.toHaveBeenCalled();
  });
});
