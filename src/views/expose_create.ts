import {
  mdiDelete,
  mdiFileDocumentEdit,
  mdiPlus,
  mdiFloppy,
  mdiCodeBraces,
  mdiPlaylistEdit,
} from "@mdi/js";
import deepClone from "deep-clone-simple";
import type { TemplateResult, PropertyValues } from "lit";
import { LitElement, html, css, nothing } from "lit";
import { consume } from "@ha/common/decorators/consume";
import { customElement, property, state, query } from "lit/decorators";
import { Task } from "@lit/task";

import type { HassConfig, HassEntityState } from "home-assistant-js-websocket";

import "@ha/layouts/hass-loading-screen";
import "@ha/layouts/hass-subpage";
import "@ha/components/ha-alert";
import "@ha/components/ha-button";
import "@ha/components/ha-card";
import "@ha/components/ha-adaptive-dialog";
import "@ha/components/ha-expansion-panel";
import "@ha/components/ha-textarea";
import "@ha/components/ha-icon-button";
import "@ha/components/ha-state-icon";
import "@ha/components/ha-svg-icon";
import "@ha/components/ha-switch";
import "@ha/components/ha-yaml-editor";
import type { HaYamlEditor } from "@ha/components/ha-yaml-editor";
import "@ha/components/entity/ha-entity-picker";
import "@ha/components/entity/ha-entity-attribute-picker";

import { consumeEntityState } from "@ha/common/decorators/consume-context-entry";
import { mainWindow } from "@ha/common/dom/get_main_window";
import { throttle } from "@ha/common/util/throttle";
import {
  apiContext,
  configContext,
  formattersContext,
  fullEntitiesContext,
} from "@ha/data/context";
import type { EntityRegistryEntry } from "@ha/data/entity/entity_registry";
import { showConfirmationDialog } from "@ha/dialogs/generic/show-dialog-box";
import { DirtyStateProviderMixin } from "@ha/mixins/dirty-state-provider-mixin";
import { KeyboardShortcutMixin } from "@ha/mixins/keyboard-shortcut-mixin";
import type { HomeAssistantApi, HomeAssistantFormatters, Route } from "@ha/types";

import "../components/knx-expose-template-preview";
import "../components/knx-group-address-selector";
import "../components/knx-selector-row";

import { updateExpose, getExposeConfig, validateExposeConfig } from "services/websocket.service";
import type {
  ExposeOption,
  ExposeConfigData,
  ExposeResult,
  ErrorDescription,
} from "types/entity_data";
import {
  exposeGroupsContext,
  type ExposeGroupsContextValue,
} from "../data/knx-expose-groups-context";
import { KnxGroupAddressUsageProvider } from "../data/knx-group-address-usage-context";
import type { KnxHaSelector, GASelectorOptions } from "../types/schema";
import { yamlModeShortcutHint } from "../utils/common";
import { setNestedValue } from "../utils/config-helper";
import { isMissingEntity } from "../utils/missing-entity";
import { exitFlow, navigateInFlow, navigateToError } from "../utils/navigation";
import { PreventUnsavedMixin } from "../mixins/prevent-unsaved-mixin";
import {
  extractValidationErrors,
  getValidationError,
  localizeValidationErrors,
} from "../utils/validation";

import { knxProjectContext } from "../data/knx-project-context";
import { KNXLogger } from "../tools/knx-logger";
import type { KNX } from "../types/knx";
import type { KNXProject } from "../types/websocket";
import { consumeKnxLocalize } from "../localize/consume-knx-localize";
import type { KnxLocalizeFunc } from "../localize/localize";

const logger = new KNXLogger("knx-create-expose");

const GA_SELECTOR_OPTIONS: GASelectorOptions = {
  write: { required: true },
  dptClasses: ["numeric", "enum", "string", "complex"],
};

const DEFAULT_SELECTOR: KnxHaSelector = {
  type: "ha_selector",
  name: "default",
  selector: { object: {} },
};

const VALUE_TEMPLATE_SELECTOR: KnxHaSelector = {
  type: "ha_selector",
  name: "value_template",
  placeholder: "{# example: invert a percent attribute #}\n{{ 100 - value }}",
  selector: { template: { preview: false } },
};

const COOLDOWN_SELECTOR: KnxHaSelector = {
  type: "ha_selector",
  name: "cooldown",
  selector: {
    duration: { allow_negative: false, enable_millisecond: true, enable_day: false },
  },
};

const SEND_ON_INIT_SELECTOR: KnxHaSelector = {
  type: "ha_selector",
  name: "send_on_init",
  default: false,
  selector: { boolean: {} },
};

const PERIODIC_SEND_SELECTOR: KnxHaSelector = {
  type: "ha_selector",
  name: "periodic_send",
  selector: {
    duration: { allow_negative: false, enable_millisecond: true, enable_day: false },
  },
};

const RESPOND_TO_READ_SELECTOR: KnxHaSelector = {
  type: "ha_selector",
  name: "respond_to_read",
  default: true,
  selector: { boolean: {} },
};

const WRITE_BACK_SELECTOR: KnxHaSelector = {
  type: "ha_selector",
  name: "write_back",
  default: false,
  selector: { boolean: {} },
};

const SOURCE_WHITELIST_SELECTOR: KnxHaSelector = {
  type: "ha_selector",
  name: "source_whitelist",
  // combo-box (type + Enter to add a chip); commits on Enter, not per keystroke,
  // so the input keeps focus. Free-form values; each is validated as a KNX
  // individual address by the backend.
  selector: { select: { multiple: true, custom_value: true, options: [] } },
};

const HIDDEN_ATTRIBUTES = new Set([
  "attribution",
  "hidden",
  "id",
  "icon",
  "options",
  "supported_features",
  "unit_of_measurement",
  "state_class",
  "device_class",
  "friendly_name",
  "supported_color_modes",
  "min_color_temp_kelvin",
  "max_color_temp_kelvin",
  "hvac_modes",
  "preset_modes",
]);

@customElement("knx-create-expose")
export class KNXCreateExpose extends DirtyStateProviderMixin<ExposeConfigData>()(
  PreventUnsavedMixin(KeyboardShortcutMixin(LitElement)),
) {
  @consume({ context: apiContext, subscribe: true })
  private _api!: HomeAssistantApi;

  @property({ attribute: false }) public knx!: KNX;

  @state()
  @consumeKnxLocalize()
  private localize!: KnxLocalizeFunc;

  @property({ type: Object }) public route!: Route;

  @property({ type: Boolean, reflect: true }) public narrow!: boolean;

  @property({ type: String, attribute: "back-path" }) public backPath?: string;

  @state() private _entityId?: string;

  @state() private _config: ExposeConfigData = { options: [{ ga: {} }] };

  @state() private _validationErrors?: ErrorDescription[];

  @state() private _validationBaseError?: string;

  @state() private _showRawValues = false;

  @state() private _showNotesDialog = false;

  @state() private _mode: "gui" | "yaml" = "gui";

  @state() private _yamlErrors?: string;

  @query("ha-yaml-editor") private _yamlEditor?: HaYamlEditor;

  @state()
  @consume({ context: knxProjectContext, subscribe: true })
  private _projectData: KNXProject | null = null;

  @state()
  @consumeEntityState({ entityIdPath: ["_entityId"] })
  private _stateObj?: HassEntityState | null;

  /** The entity of the `copy` URL parameter, whose expose options are taken over. */
  @state() private _copyFromEntityId?: string;

  @state()
  @consumeEntityState({ entityIdPath: ["_copyFromEntityId"] })
  private _copyFromStateObj?: HassEntityState | null;

  /** undefined until loaded */
  @state()
  @consume({ context: fullEntitiesContext, subscribe: true })
  private _entityRegistry?: EntityRegistryEntry[];

  @state()
  @consume({ context: configContext, subscribe: true, transform: ({ config }) => config.state })
  private _configState!: HassConfig["state"];

  @state()
  @consume({ context: formattersContext, subscribe: true })
  private _formatters!: HomeAssistantFormatters;

  @consume({ context: exposeGroupsContext, subscribe: false })
  private _exposeGroupsCtx: ExposeGroupsContextValue | null = null;

  // not the warning about a missing entity
  @query('ha-alert[alert-type="error"]') private _alertElement?: HTMLElement;

  private _intent?: "create" | "edit";

  private _configLoadTask = new Task(this, {
    args: () => [this._entityId] as const,
    task: async ([entityId]) => {
      if (!entityId) return;
      // clone into this realm - the panel runs in an iframe, and the `deepEqual` used for
      // dirty state tracking compares constructors, which differ between the two realms
      this._config = deepClone(await getExposeConfig(this._api, entityId));

      const urlParams = new URLSearchParams(mainWindow.location.search);
      const copyFrom = urlParams.get("copy");
      if (copyFrom && copyFrom !== entityId) {
        const copyConfig = await getExposeConfig(this._api, copyFrom);
        logger.debug("Copying expose options from", copyFrom, copyConfig);
        this._config = deepClone(copyConfig);
      }
      if (this._config.options.length === 0) {
        this._config = { ...this._config, options: [{ ga: {} }] };
      }
      this._validationErrors = undefined;
      this._validationBaseError = undefined;
      // the loaded config - or the one copied from another entity - is the clean state
      this._initDirtyTracking({ type: "deep" }, deepClone(this._config));
    },
  });

  private _groupAddressUsageProvider = new KnxGroupAddressUsageProvider(this, { type: "expose" });

  private _backendLocalize = (key: string) => {
    const fullKey = `component.knx.config_panel.expose.create.${key}` as const;
    // Form descriptions are optional (some fields have none on purpose), so look them up
    // via localize.optional: a missing one renders empty instead of being reported.
    return key.endsWith(".description") ? this.localize.optional(fullKey) : this.localize(fullKey);
  };

  protected willUpdate(changedProperties: PropertyValues<this>) {
    super.willUpdate(changedProperties); // unsaved changes listeners are handled by the mixin
    if (changedProperties.has("route")) {
      this._copyFromEntityId =
        new URLSearchParams(mainWindow.location.search).get("copy") ?? undefined;
      const intent = this.route.prefix.split("/").slice(-1)[0];
      if (intent === "create" || intent === "edit") {
        this._intent = intent;
      } else {
        logger.error("Unknown intent", intent);
        this._intent = undefined;
        return;
      }

      // parse entity_id from path for both create and edit
      // e.g. /knx/expose/create/light.living_room -> path: "/light.living_room"
      const entityId = this.route.path.split("/")[1] || undefined;
      if (entityId !== this._entityId) {
        this._entityId = entityId;
        this._groupAddressUsageProvider.setExcludedEntityId(entityId);
        this._config = { options: [{ ga: {} }] };
        // reset tracking - the load task sets the baseline once the config is known
        this._initDirtyTracking({ type: "deep" }, deepClone(this._config));
        this._validationErrors = undefined;
        this._validationBaseError = undefined;
        this._mode = "gui";
        this._yamlErrors = undefined;
      }
    }
  }

  protected render(): TemplateResult {
    if (!this._intent) {
      return html`<hass-loading-screen></hass-loading-screen>`;
    }
    return this._renderContent();
  }

  private _renderConfigTask() {
    if (!this._entityId) return nothing;
    return this._configLoadTask.render({
      initial: () => nothing,
      pending: () => nothing,
      error: (err) => {
        logger.error("Error loading expose config", err);
        return html`<ha-alert alert-type="error"
          >${this.localize("component.knx.config_panel.expose.create.load_error")}</ha-alert
        >`;
      },
      complete: () => {
        const baseErrors = extractValidationErrors(this._validationErrors, "data");
        return html`
          ${this._config.options.map((option, idx) =>
            this._renderExposeOption(option, idx, baseErrors),
          )}
          <div class="add-button-row">
            <ha-button @click=${this._addExpose}>
              <ha-svg-icon slot="start" .path=${mdiPlus}></ha-svg-icon>
              ${this.localize("component.knx.config_panel.expose.create.add_expose")}
            </ha-button>
          </div>
        `;
      },
    });
  }

  private _renderContent(): TemplateResult {
    if (!this._entityId) {
      return this._renderEntityPicker();
    }
    return this._renderConfig();
  }

  private _renderEntityPicker(): TemplateResult {
    const copyFrom = this._copyFromEntityId;

    return html`
      <hass-subpage
        .narrow=${this.narrow}
        .backCallback=${this._exitExposeFlow}
        .header=${this.localize("component.knx.config_panel.expose.create.title")}
      >
        <div class="content">
          <ha-card outlined>
            <div class="card-content">
              <ha-entity-picker
                .label=${this.localize("component.knx.config_panel.expose.create.entity.label")}
                .helper=${this.localize(
                  "component.knx.config_panel.expose.create.entity.description",
                )}
                .value=${""}
                required
                @value-changed=${this._entityChanged}
              ></ha-entity-picker>
            </div>
          </ha-card>
          ${
            copyFrom
              ? html` <ha-alert alert-type="info">
                  ${this.localize("component.knx.config_panel.expose.create.copy_info", {
                    entity_name: this._copyFromStateObj?.attributes.friendly_name ?? "?",
                    entity_id: copyFrom,
                  })}
                </ha-alert>`
              : nothing
          }
        </div>
      </hass-subpage>
    `;
  }

  private _renderConfig(): TemplateResult {
    const create = this._intent === "create";

    return html`
      <hass-subpage
        .narrow=${this.narrow}
        .backPath=${this.backPath}
        .backCallback=${create ? this._backToEntityPicker : this._exitExposeFlow}
        .scrollable=${this._mode === "gui"}
        .header=${
          create
            ? this.localize("component.knx.config_panel.expose.create.title")
            : `${this.localize("ui.common.edit")}: ${this._entityId}`
        }
      >
        <ha-icon-button
          slot="toolbar-icon"
          .label=${`${this.localize(
            this._mode === "gui"
              ? "ui.panel.config.automation.editor.edit_yaml"
              : "ui.panel.config.automation.editor.edit_ui",
          )} (${yamlModeShortcutHint(this.localize)})`}
          .path=${this._mode === "gui" ? mdiCodeBraces : mdiPlaylistEdit}
          @click=${this._toggleMode}
        ></ha-icon-button>
        ${this.narrow && this._mode === "gui" ? this._renderNotesDialog() : nothing}
        <div
          class="content config-layout ${this.narrow ? "" : "wide"} ${
            this._mode === "yaml" ? "yaml-mode" : ""
          }"
        >
          <div class="entity-column">
            <div class="entity-sticky-stack">
              ${this._renderMissingEntityAlert()} ${this._renderEntityInfo()}
              ${!this.narrow && this._mode === "gui" ? this._renderNotesCard() : nothing}
            </div>
          </div>
          <div class="config-column">
            ${
              this._mode === "gui"
                ? html` ${this._renderConfigTask()} ${this._renderValidationAlert()} `
                : html`
                    ${this._renderValidationAlert()}
                    <ha-yaml-editor
                      .defaultValue=${this._config}
                      @value-changed=${this._yamlChanged}
                    ></ha-yaml-editor>
                    <p class="yaml-hint">
                      ${this.localize("component.knx.config_panel.expose.create.yaml.mode_hint")}
                    </p>
                  `
            }
          </div>
        </div>
        <ha-button
          slot="fab"
          size="l"
          @click=${this._save}
          ?disabled=${
            !Array.isArray(this._config?.options) ||
            this._config.options.some((e) => !e.ga?.write) ||
            !!this._yamlErrors
          }
        >
          <ha-svg-icon slot="start" .path=${create ? mdiPlus : mdiFloppy}></ha-svg-icon>
          ${create ? this.localize("ui.common.create") : this.localize("ui.common.save")}
        </ha-button>
        ${
          this.narrow && this._entityId && this._mode === "gui"
            ? html`
                <ha-button
                  class="notes-fab"
                  size="l"
                  variant="neutral"
                  @click=${this._openNotesDialog}
                >
                  <ha-svg-icon slot="start" .path=${mdiFileDocumentEdit}></ha-svg-icon>
                  ${this.localize("component.knx.config_panel.expose.create.notes.label")}
                </ha-button>
              `
            : nothing
        }
      </hass-subpage>
    `;
  }

  private _renderMissingEntityAlert(): TemplateResult | typeof nothing {
    const entityId = this._entityId!;
    if (!isMissingEntity(entityId, this._stateObj, this._entityRegistry, this._configState)) {
      return nothing;
    }
    return html`
      <ha-alert alert-type="warning" .title=${this.localize("expose_entity_missing_title")}>
        ${this.localize("expose_entity_missing_description")}
      </ha-alert>
    `;
  }

  private _renderEntityInfo(): TemplateResult | typeof nothing {
    if (!this._stateObj) return nothing;
    const stateObj = this._stateObj;
    const name = stateObj.attributes.friendly_name ?? this._entityId!;
    const visibleAttrs = Object.keys(stateObj.attributes).filter(
      (attr) => !HIDDEN_ATTRIBUTES.has(attr),
    );
    return html`
      <ha-card outlined>
        <div class="entity-info">
          <div class="entity-info-header">
            <div class="entity-info-title">
              <ha-state-icon class="entity-icon" .stateObj=${stateObj}></ha-state-icon>
              <div class="entity-info-text">
                <div class="entity-name">${name}</div>
                <div class="entity-id">${this._entityId}</div>
              </div>
            </div>
            <div class="raw-toggle-row">
              <span class="raw-toggle-label"
                >${this.localize("component.knx.config_panel.expose.create.show_raw_values")}</span
              >
              <ha-switch
                .checked=${this._showRawValues}
                @change=${this._showRawValuesChanged}
              ></ha-switch>
            </div>
          </div>
          <div class="entity-attrs">
            <div class="entity-attr">
              <span class="attr-name"
                >${this.localize("ui.components.selectors.selector.types.state")}</span
              >
              <span class="attr-value"
                >${
                  this._showRawValues
                    ? this._toRawValueString(stateObj.state)
                    : this._formatters.formatEntityState(stateObj)
                }</span
              >
            </div>
            ${visibleAttrs.map(
              (attr) => html`
                <div class="entity-attr">
                  <span class="attr-name"
                    >${this._formatters.formatEntityAttributeName(stateObj, attr)}</span
                  >
                  <span class="attr-value"
                    >${
                      this._showRawValues
                        ? this._toRawValueString(stateObj.attributes[attr])
                        : this._formatters.formatEntityAttributeValue(stateObj, attr)
                    }</span
                  >
                </div>
              `,
            )}
          </div>
        </div>
      </ha-card>
    `;
  }

  private _showRawValuesChanged(ev: Event) {
    this._showRawValues = (ev.currentTarget as HTMLInputElement).checked;
  }

  private _renderValidationAlert(): TemplateResult | typeof nothing {
    if (!this._validationBaseError) {
      return nothing;
    }
    return html`
      <ha-alert alert-type="error">
        <details>
          <summary>
            <b>${this.localize("component.knx.config_panel.expose.create.validation_error")}</b>
          </summary>
          <p>${this._validationBaseError}</p>
          ${
            this._validationErrors?.map(
              (err) =>
                html`<p>
                  ${err.code ?? "invalid"}: ${err.message}
                  ${err.path ? "in " + err.path.join(" / ") : ""}
                </p>`,
            ) ?? nothing
          }
        </details>
      </ha-alert>
    `;
  }

  /** Ctrl/Cmd+Shift+Y switches between the form and the YAML editor, like HA's editors. */
  protected supportedShortcutsInInput(): SupportedShortcuts {
    return { Y: () => this._toggleMode() };
  }

  private _toggleMode = async () => {
    if (this._mode === "yaml") {
      if (this._yamlErrors) {
        const confirmed = await showConfirmationDialog(this, {
          text: `${this.localize("component.knx.config_panel.expose.create.yaml.yaml_error")} ${this._yamlErrors}`,
          confirmText: this.localize("ui.common.continue"),
          destructive: true,
          dismissText: this.localize("ui.common.cancel"),
        });
        if (!confirmed) return;
      }
      this._yamlErrors = undefined;
      this._mode = "gui";
      return;
    }
    this._mode = "yaml";
    await this.updateComplete;
    this._yamlEditor?.focus();
  };

  private _yamlChanged(ev: CustomEvent) {
    ev.stopPropagation();
    if (!ev.detail.isValid) {
      this._yamlErrors = ev.detail.errorMsg;
      return;
    }
    this._yamlErrors = undefined;
    this._setConfig(ev.detail.value as ExposeConfigData);
    if (this._validationErrors) {
      this._validate();
    }
  }

  private _renderNotesCard(): TemplateResult {
    return html`
      <ha-card outlined>
        <div class="card-header">
          ${this.localize("component.knx.config_panel.expose.create.notes.label")}
        </div>
        <div class="card-content">
          <ha-textarea
            class="notes-textarea"
            .placeholder=${this.localize(
              "component.knx.config_panel.expose.create.notes.placeholder",
            )}
            .rows=${this._getNotesRows()}
            .value=${this._config.notes ?? ""}
            @input=${this._updateNotes}
          ></ha-textarea>
        </div>
      </ha-card>
    `;
  }

  private _renderNotesDialog(): TemplateResult {
    return html`
      <ha-adaptive-dialog
        .open=${this._showNotesDialog}
        @closed=${this._closeNotesDialog}
        .headerTitle=${this.localize("component.knx.config_panel.expose.create.notes.label")}
      >
        <ha-textarea
          .rows=${this._getNotesRows()}
          class="notes-textarea"
          .placeholder=${this.localize(
            "component.knx.config_panel.expose.create.notes.placeholder",
          )}
          .value=${this._config.notes ?? ""}
          @input=${this._updateNotes}
        ></ha-textarea>
      </ha-adaptive-dialog>
    `;
  }

  private _getNotesRows(): number {
    const notes = this._config.notes ?? "";
    const newlineCount = (notes.match(/\n/g) ?? []).length;
    const softWrapLines = Math.ceil(notes.length / 100);
    return Math.max(4, newlineCount + softWrapLines + 1);
  }

  private _updateNotes(ev: Event) {
    const textarea = ev.currentTarget as { value?: string } | null;
    const value = textarea?.value ?? "";
    const config = { ...this._config };
    setNestedValue(config, "notes", value || undefined, logger);
    this._setConfig(config as ExposeConfigData);
  }

  private _openNotesDialog() {
    this._showNotesDialog = true;
  }

  private _closeNotesDialog() {
    this._showNotesDialog = false;
  }

  private _toRawValueString(value: unknown): string {
    if (value === null) return "None";
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }

  private _renderExposeOption(
    option: ExposeOption,
    idx: number,
    errors?: ErrorDescription[],
  ): TemplateResult {
    const optionErrors = this._getExposeOptionValidationErrorsForIndex(errors, idx);
    const optionError = getValidationError(optionErrors);
    const attributeError = getValidationError(optionErrors, "attribute");
    const gaErrors = extractValidationErrors(optionErrors, "ga");
    const title = this._stateObj
      ? option.attribute
        ? this._formatters.formatEntityAttributeName(this._stateObj, option.attribute)
        : this.localize("ui.components.selectors.selector.types.state")
      : "";
    const gaName = option.ga?.write
      ? (this._projectData?.group_addresses[option.ga.write]?.name ?? option.ga.write)
      : "";
    return html`
      <ha-expansion-panel outlined expanded left-chevron .header=${title} .secondary=${gaName}>
        ${
          this._config.options.length > 1
            ? html`
                <ha-icon-button
                  slot="icons"
                  data-idx=${idx}
                  .path=${mdiDelete}
                  .label=${this.localize("ui.common.delete")}
                  @click=${this._removeExpose}
                ></ha-icon-button>
              `
            : nothing
        }
        <div class="panel-content">
          ${
            optionError
              ? html` <ha-alert alert-type="error">${optionError.message}</ha-alert> `
              : nothing
          }
          <ha-entity-attribute-picker
            data-idx=${idx}
            allow-custom-value
            .key=${"attribute"}
            .entityId=${this._entityId}
            .value=${option.attribute ?? ""}
            .label=${this.localize("ui.components.selectors.selector.types.attribute")}
            .helper=${this.localize(
              "component.knx.config_panel.expose.create.attribute.description",
            )}
            .hideAttributes=${[...HIDDEN_ATTRIBUTES]}
            @value-changed=${this._updateExposeOptionAtIndex}
          ></ha-entity-attribute-picker>
          ${
            attributeError
              ? html` <ha-alert alert-type="error">${attributeError.message}</ha-alert> `
              : nothing
          }
          <knx-group-address-selector
            data-idx=${idx}
            .knx=${this.knx}
            .key=${"ga"}
            .options=${GA_SELECTOR_OPTIONS}
            .config=${option.ga ?? {}}
            .label=${this.localize("component.knx.config_panel.expose.create.ga.label")}
            .localizeFunction=${this._backendLocalize}
            .validationErrors=${gaErrors}
            @value-changed=${this._updateExposeOptionAtIndex}
          ></knx-group-address-selector>
          <ha-expansion-panel
            .header=${this.localize(
              "component.knx.config_panel.expose.create.section_advanced_options.title",
            )}
          >
            <knx-selector-row
              data-idx=${idx}
              .key=${"default"}
              .selector=${DEFAULT_SELECTOR}
              .value=${option.default ?? undefined}
              .validationErrors=${extractValidationErrors(optionErrors, "default")}
              .localizeFunction=${this._backendLocalize}
              @value-changed=${this._updateExposeOptionAtIndex}
            ></knx-selector-row>
            <knx-selector-row
              data-idx=${idx}
              .key=${"value_template"}
              .selector=${VALUE_TEMPLATE_SELECTOR}
              .value=${option.value_template}
              .validationErrors=${extractValidationErrors(optionErrors, "value_template")}
              .localizeFunction=${this._backendLocalize}
              @value-changed=${this._updateExposeOptionAtIndex}
            >
              <knx-expose-template-preview
                .entityId=${this._entityId ?? ""}
                .attribute=${option.attribute}
                .valueTemplate=${option.value_template}
              ></knx-expose-template-preview>
            </knx-selector-row>
            <knx-selector-row
              data-idx=${idx}
              .key=${"cooldown"}
              .selector=${COOLDOWN_SELECTOR}
              .value=${option.cooldown}
              .validationErrors=${extractValidationErrors(optionErrors, "cooldown")}
              .localizeFunction=${this._backendLocalize}
              @value-changed=${this._updateExposeOptionAtIndex}
            ></knx-selector-row>
            <knx-selector-row
              data-idx=${idx}
              .key=${"send_on_init"}
              .selector=${SEND_ON_INIT_SELECTOR}
              .value=${option.send_on_init}
              .validationErrors=${extractValidationErrors(optionErrors, "send_on_init")}
              .localizeFunction=${this._backendLocalize}
              @value-changed=${this._updateExposeOptionAtIndex}
            ></knx-selector-row>
            <knx-selector-row
              data-idx=${idx}
              .key=${"periodic_send"}
              .selector=${PERIODIC_SEND_SELECTOR}
              .value=${option.periodic_send}
              .validationErrors=${extractValidationErrors(optionErrors, "periodic_send")}
              .localizeFunction=${this._backendLocalize}
              @value-changed=${this._updateExposeOptionAtIndex}
            ></knx-selector-row>
            <knx-selector-row
              data-idx=${idx}
              .key=${"respond_to_read"}
              .selector=${RESPOND_TO_READ_SELECTOR}
              .value=${option.respond_to_read}
              .validationErrors=${extractValidationErrors(optionErrors, "respond_to_read")}
              .localizeFunction=${this._backendLocalize}
              @value-changed=${this._updateExposeOptionAtIndex}
            ></knx-selector-row>
            <knx-selector-row
              data-idx=${idx}
              .hass=${this.hass}
              .key=${"write_back"}
              .selector=${WRITE_BACK_SELECTOR}
              .value=${option.write_back}
              .validationErrors=${extractValidationErrors(optionErrors, "write_back")}
              .localizeFunction=${this._backendLocalize}
              @value-changed=${this._updateExposeOptionAtIndex}
            ></knx-selector-row>
            ${option.write_back
              ? html`<knx-selector-row
                  data-idx=${idx}
                  .hass=${this.hass}
                  .key=${"source_whitelist"}
                  .selector=${SOURCE_WHITELIST_SELECTOR}
                  .value=${option.source_whitelist}
                  .validationErrors=${extractValidationErrors(optionErrors, "source_whitelist")}
                  .localizeFunction=${this._backendLocalize}
                  @value-changed=${this._updateExposeOptionAtIndex}
                ></knx-selector-row>`
              : nothing}
          </ha-expansion-panel>
        </div>
      </ha-expansion-panel>
    `;
  }

  private _getExposeOptionValidationErrorsForIndex(
    errors: ErrorDescription[] | undefined,
    idx: number,
  ): ErrorDescription[] | undefined {
    const optionErrors = extractValidationErrors(errors, "options");
    return optionErrors ? extractValidationErrors(optionErrors, String(idx)) : undefined;
  }

  private _entityChanged(ev: CustomEvent) {
    const entityId = (ev.detail.value as string) || undefined;
    if (entityId) {
      // stay in the same history entry - the create flow is left by `exitFlow`
      navigateInFlow(`/knx/expose/create/${entityId}${mainWindow.location.search}`);
    }
  }

  private _backToEntityPicker = async () => {
    if (!(await this.promptDiscardChanges())) return;
    navigateInFlow(`/knx/expose/create${mainWindow.location.search}`);
  };

  private _exitExposeFlow = async () => {
    if (!(await this.promptDiscardChanges())) return;
    exitFlow("/knx/expose/view");
  };

  private _setConfig(config: ExposeConfigData) {
    this._config = config;
    this._updateDirtyState(config);
  }

  protected override hasUnsavedChanges(): boolean {
    // invalid yaml is not applied to the config, but is unsaved input nonetheless
    return this.isDirtyState || !!this._yamlErrors;
  }

  protected override async promptDiscardChanges(): Promise<boolean> {
    if (!this.hasUnsavedChanges()) return true;
    return showConfirmationDialog(this, {
      text: this.localize("ui.panel.config.common.editor.confirm_unsaved"),
      confirmText: this.localize("ui.common.leave"),
      dismissText: this.localize("ui.common.stay"),
      destructive: true,
    });
  }

  private _addExpose() {
    this._setConfig({ ...this._config, options: [...this._config.options, { ga: {} }] });
  }

  private _removeExpose(ev: Event) {
    ev.preventDefault();
    ev.stopPropagation();
    const idx = parseInt((ev.currentTarget as HTMLElement).dataset.idx ?? "0");
    this._setConfig({ ...this._config, options: this._config.options.filter((_, i) => i !== idx) });
    if (this._validationErrors) this._validate();
  }

  private _updateExposeOptionAtIndex(ev: CustomEvent<{ value: unknown }>) {
    const target = ev.currentTarget as HTMLElement & { key?: string; selector?: KnxHaSelector };
    const idx = parseInt(target.dataset.idx ?? "0");
    const key = target.key;
    if (!key) return;
    const newOptions = [...this._config.options];
    const nextItem: Record<string, any> = {
      ...newOptions[idx],
      ga: { ...(newOptions[idx].ga ?? {}) },
    };
    let value = ev.detail.value ?? undefined;
    if (
      value !== undefined &&
      typeof target.selector?.selector === "object" &&
      "duration" in target.selector.selector
    ) {
      const duration = value as {
        hours?: number;
        minutes?: number;
        seconds?: number;
        milliseconds?: number;
      };
      // convert duration object to seconds for storage
      value =
        (duration.hours ?? 0) * 3600 +
        (duration.minutes ?? 0) * 60 +
        (duration.seconds ?? 0) +
        (duration.milliseconds ?? 0) / 1000;
    }
    setNestedValue(nextItem, key, value, logger);
    // dropping write-back also drops any stale whitelist so it isn't persisted
    if (key === "write_back" && !value) {
      delete nextItem.source_whitelist;
    }
    newOptions[idx] = nextItem as ExposeOption;
    this._setConfig({ ...this._config, options: newOptions });
    logger.debug("Updated expose item", idx, key, value, "new config:", this._config);
    if (this._validationErrors) this._validate();
  }

  private _validate = throttle(() => {
    if (!this._entityId) return;
    validateExposeConfig(this._api, this._entityId, this._config)
      .then((result) => this._handleResult(result, false))
      .catch((err) => {
        logger.error("validateExposeConfig", err);
        navigateToError(err);
      });
  }, 250);

  private async _save(ev: Event) {
    ev.stopPropagation();
    if (!this._entityId) return;
    try {
      logger.debug("Saving expose config", this._config);
      const result = await updateExpose(this._api, this._entityId, this._config);
      if (this._handleResult(result, true)) return;
      logger.debug("Successfully saved expose", this._entityId);
      this._markDirtyStateClean();
      this._exposeGroupsCtx?.reload();
      await exitFlow("/knx/expose/view");
    } catch (err) {
      logger.error("Error saving expose", err);
      navigateToError(err);
    }
  }

  private _handleResult(result: ExposeResult, final: boolean): boolean {
    if (!result.success) {
      logger.warn("Validation error", result);
      this._validationErrors = localizeValidationErrors(this.localize.optional, result.errors);
      this._validationBaseError = result.error_base;
      if (final) {
        setTimeout(() => this._alertElement?.scrollIntoView({ behavior: "smooth" }));
      }
      return true;
    }
    this._validationErrors = undefined;
    this._validationBaseError = undefined;
    return false;
  }

  static styles = css`
    hass-loading-screen {
      --app-header-background-color: var(--sidebar-background-color);
      --app-header-text-color: var(--sidebar-text-color);
    }

    ha-expansion-panel {
      margin-bottom: 16px;

      > :first-child {
        /* between header and collapsible container */
        margin-top: 16px;
      }
    }
    ha-expansion-panel > knx-selector-row:first-child {
      border: 0;
    }

    .content {
      display: flex;
      flex-direction: column;
      gap: 16px;
      max-width: 720px;
      margin: 20px auto 80px; /* leave space for fab */
      padding: 0 16px;
    }

    .content.yaml-mode {
      height: 100%;
      max-width: none;
      margin: 0;
      padding: 16px;
      overflow: hidden;
    }

    .config-layout.wide {
      display: grid;
      grid-template-columns: minmax(280px, 360px) minmax(0, 1fr);
      max-width: 1200px;
      align-items: start;
      gap: 16px;
    }

    .config-layout.wide.yaml-mode {
      align-items: stretch;
      max-width: none;
    }

    .entity-column {
      min-width: 0;
    }

    .config-layout.wide .entity-column {
      position: sticky;
      top: 16px;
      align-self: start;
      max-height: calc(100vh - 32px);
      overflow: auto;
    }

    .config-layout.wide.yaml-mode .entity-column {
      position: static;
      max-height: none;
    }

    .yaml-mode .entity-column {
      min-height: 0;
      overflow-y: auto;
    }

    .config-column {
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .yaml-mode .config-column {
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }

    ha-yaml-editor {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      --code-mirror-height: 100%;
    }

    .yaml-hint {
      margin: 0;
      padding-right: 140px; /* keep every wrapped line clear of the floating fab */
      color: var(--secondary-text-color);
      font-size: var(--ha-font-size-s, 12px);
    }

    .config-layout.wide .entity-sticky-stack {
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .panel-content {
      padding: 0 16px 16px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .entity-info {
      padding: 16px;
    }

    .entity-info-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 8px;
    }

    .entity-info-title {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      min-width: 0;
    }

    .entity-info-text {
      min-width: 0;
    }

    .entity-icon {
      margin-top: 2px;
    }

    .entity-name {
      font-size: 1.1rem;
      font-weight: 500;
    }

    .entity-id {
      font-size: 0.85rem;
      color: var(--secondary-text-color);
      margin-bottom: 12px;
    }

    .raw-toggle-row {
      display: flex;
      align-items: center;
      gap: 8px;
      white-space: nowrap;
    }

    .raw-toggle-label {
      font-size: 0.85rem;
      color: var(--secondary-text-color);
    }

    .entity-attrs {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px 16px;
    }

    .entity-attr {
      display: contents;
    }

    .attr-name {
      font-size: 0.9rem;
      color: var(--secondary-text-color);
    }

    .attr-value {
      font-size: 0.9rem;
      text-align: end;
    }

    .add-button-row {
      display: flex;
      justify-content: center;
    }

    .notes-fab {
      position: fixed;
      left: max(16px, var(--safe-area-inset-left));
      bottom: calc(16px + var(--safe-area-inset-bottom));
      z-index: 6;
      --mdc-theme-secondary: var(--state-inactive-color) !important;
    }

    ha-alert {
      display: block;

      & summary {
        padding: 10px;
      }
    }

    .notes-textarea {
      display: block;
      width: 100%;
      max-height: 75vh;
      overflow: auto;
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-create-expose": KNXCreateExpose;
  }
}
