import { ContextProvider } from "@lit/context";
import type { LitElement, PropertyValues } from "lit";
import { css, html } from "lit";
import { customElement, property, state } from "lit/decorators";

import { applyThemesOnElement } from "@ha/common/dom/apply_themes_on_element";
import { canOverrideAlphanumericInput } from "@ha/common/dom/can-override-input";
import { fireEvent } from "@ha/common/dom/fire_event";
import { mainWindow } from "@ha/common/dom/get_main_window";
import { listenMediaQuery } from "@ha/common/dom/media_query";
import { computeRTL, computeDirectionStyles } from "@ha/common/util/compute_rtl";
import { navigate } from "@ha/common/navigate";
import { narrowViewportContext } from "@ha/data/context";
import { makeDialogManager } from "@ha/dialogs/make-dialog-manager";
import "@ha/layouts/hass-loading-screen";
import "@ha/resources/append-ha-style";
import { contextMixin } from "@ha/state/context-mixin";
import { clearBrandsTokenRefresh, fetchAndScheduleBrandsAccessToken } from "@ha/util/brands-url";

import type { HomeAssistant, Route } from "@ha/types";

import { KnxElement } from "./knx";
import "./knx-router";
import { showKnxSendDialog } from "./dialogs/show-knx-send-dialog";
import type { KNX } from "./types/knx";
import type { LocationChangedEvent } from "./types/navigation";

declare global {
  // for fire event
  interface HASSDomEvents {
    "knx-reload": undefined;
  }
}

@customElement("knx-frontend")
class KnxFrontend extends contextMixin(KnxElement) {
  @property({ attribute: false }) public hass!: HomeAssistant;

  @property({ attribute: false }) public knx!: KNX;

  /** Host panel viewport flag, mirrored into the iframe's HA context for tab/header layout. */
  @property({ attribute: false }) public narrow = false;

  @property({ attribute: false }) public route!: Route;

  @state() private _translationsLoaded = false;

  /** The language the translations were last requested for. */
  private _translationsLanguage?: string;

  /**
   * Provides HA's viewport context inside the iframe, which outer context events cannot cross.
   * `knx-tabs-subpage-data`'s HA subpage consumes this independently of the view's own `narrow` property.
   */
  private _narrowViewportProvider = new ContextProvider(this, {
    context: narrowViewportContext,
    initialValue: this.narrow,
  });

  protected async firstUpdated(_changedProps: PropertyValues<this>) {
    if (!this.hass) {
      return;
    }
    // connect contexts by contextMixin
    this.hassConnected();

    if (!this.knx) {
      await this._initKnx();
    }
    // knx object must be initialized before loading translations
    if (this.knx && !this._translationsLoaded) {
      await this._loadTranslations();
    }

    void fetchAndScheduleBrandsAccessToken(this.hass.callWS).then((changed) => {
      if (!this.isConnected) {
        clearBrandsTokenRefresh();
      } else if (changed) {
        this._updateHass({});
      }
    });

    this.addEventListener("knx-location-changed", (e) => this._setRoute(e as LocationChangedEvent));

    this.addEventListener("knx-reload", async (_) => {
      this.knx.log.debug("Reloading KNX object");
      await this._initKnx();
    });

    computeDirectionStyles(
      computeRTL(this.hass.language, this.hass.translationMetadata.translations),
      this.parentElement as LitElement,
    );

    window.focus(); // set focus to ensure custom knx hotkey fires when (re)loading the page
    document.body.addEventListener("keydown", (ev: KeyboardEvent) => {
      if (ev.ctrlKey || ev.shiftKey || ev.metaKey || ev.altKey) {
        // Ignore if modifier keys are pressed
        return;
      }
      if (["a", "c", "d", "e", "m"].includes(ev.key)) {
        // @ts-ignore
        fireEvent(mainWindow, "hass-quick-bar-trigger", ev, {
          bubbles: false,
        });
      }
      // Open KNX send dialog with "s" hotkey
      if (ev.key === "s") {
        if (
          !this.hass?.enableShortcuts ||
          !canOverrideAlphanumericInput(ev.composedPath()) ||
          ev.defaultPrevented
        ) {
          return;
        }
        ev.preventDefault();
        showKnxSendDialog(this, { knx: this.knx });
      }
    });

    listenMediaQuery("(prefers-color-scheme: dark)", (_matches) => {
      this._applyTheme();
    });

    makeDialogManager(this);
  }

  public disconnectedCallback() {
    super.disconnectedCallback();
    clearBrandsTokenRefresh();
  }

  /** Publishes changed host values to descendant HA contexts before rendering the KNX page. */
  protected willUpdate(changedProperties: PropertyValues<this>) {
    if (changedProperties.has("narrow")) {
      this._narrowViewportProvider.setValue(this.narrow);
    }
    if (changedProperties.has("hass")) {
      // update context providers when hass changes
      this._updateHass(this.hass);
      // dialogs opened from the panel only receive hass updates through this
      this.hassChanged(this.hass, changedProperties.get("hass"));
      this._themeChanged(changedProperties.get("hass"));
      this._languageChanged();
    }
  }

  /**
   * Home Assistant drops the translations a panel requested when the language changes
   * and does not fetch them again, so the panel has to request them for the new language.
   */
  private _languageChanged() {
    if (
      this.knx &&
      this._translationsLanguage !== undefined &&
      this._translationsLanguage !== this.hass.language
    ) {
      // the page stays rendered - its texts follow as the translations arrive
      void this._loadTranslations();
    }
  }

  /** Follows the theme set in Home Assistant, which can differ from the OS preference. */
  private _themeChanged(oldHass?: HomeAssistant) {
    this.toggleAttribute("dark-mode", this.hass.themes?.darkMode ?? false);
    // the initial theme is applied in `firstUpdated`
    if (
      oldHass &&
      (oldHass.themes !== this.hass.themes || oldHass.selectedTheme !== this.hass.selectedTheme)
    ) {
      this._applyTheme();
    }
  }

  private async _loadTranslations() {
    this._translationsLanguage = this.hass.language;
    const results = await Promise.allSettled([
      // FE translation fragment
      this.hass.loadFragmentTranslation("config"),
      // BE translations
      this.hass.loadBackendTranslation("config_panel", "knx", false),
      this.hass.loadBackendTranslation("selector", "knx", false),
      // titles of all loaded integrations: an expose can be of any domain, not only of the
      // platforms KNX entities are created for
      this.hass.loadBackendTranslation("title"),
      this.hass.loadBackendTranslation("selector", this.knx.supportedPlatforms, false),
    ]);
    results.forEach((result, index) => {
      if (result.status === "rejected") {
        this.knx.log.error(`Failed to load translation (index ${index}):`, result.reason);
        // try loading the page even if one of the translation loads fails
      }
    });
    this._translationsLoaded = true;
  }

  protected render() {
    // Make sure translations are loaded before rendering subviews. Otherwise
    // eg. data table headers might be loaded before translations are available
    if (!this.hass || !this.knx || !this._translationsLoaded) {
      return html` <hass-loading-screen .message=${"Loading KNX..."}></hass-loading-screen> `;
    }

    return html`
      <knx-router .knx=${this.knx} .route=${this.route} .narrow=${this.narrow}></knx-router>
    `;
  }

  static styles =
    // apply "Settings" style toolbar color for `hass-subpage`
    css`
      :host {
        --app-header-background-color: var(--sidebar-background-color);
        --app-header-text-color: var(--sidebar-text-color);
        --app-header-border-bottom: 1px solid var(--divider-color);
        --knx-green: #5e8a3a;
        --knx-blue: #2a4691;
        /* for text on card backgrounds - the colors above are fills below light text */
        --knx-green-text: #50762f;
        --knx-blue-text: var(--knx-blue);
      }
      :host([dark-mode]) {
        --knx-green-text: #76a84e;
        --knx-blue-text: #7f9ce6;
      }
    `;

  private _setRoute(ev: LocationChangedEvent): void {
    if (!ev.detail?.route) {
      return;
    }
    this.route = ev.detail.route;
    navigate(this.route.path, { replace: true });
    this.requestUpdate();
  }

  private _applyTheme() {
    applyThemesOnElement(
      this.parentElement,
      this.hass.themes,
      this.hass.selectedTheme?.theme ||
        (this.hass.themes.darkMode && this.hass.themes.default_dark_theme
          ? this.hass.themes.default_dark_theme!
          : this.hass.themes.default_theme),
      {
        ...this.hass.selectedTheme,
        dark: this.hass.themes.darkMode,
      },
    );
    this.parentElement!.style.backgroundColor = "var(--primary-background-color)";
    this.parentElement!.style.color = "var(--primary-text-color)";
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-frontend": KnxFrontend;
  }
}
