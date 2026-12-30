import { mdiAutoFix, mdiPlus, mdiFloppy, mdiCodeBraces, mdiPlaylistEdit } from "@mdi/js";
import deepClone from "deep-clone-simple";
import type { TemplateResult, PropertyValues } from "lit";
import { LitElement, html, css, nothing } from "lit";
import { customElement, property, state, query } from "lit/decorators";
import { ContextProvider } from "@lit/context";
import { Task } from "@lit/task";

import "@ha/layouts/hass-loading-screen";
import "@ha/layouts/hass-subpage";
import "@ha/components/ha-alert";
import "@ha/components/ha-card";
import "@ha/components/ha-button";
import "@ha/components/ha-svg-icon";
import "@ha/components/ha-icon-button";
import "@ha/components/ha-label";
import "@ha/components/ha-yaml-editor";
import type { HaYamlEditor } from "@ha/components/ha-yaml-editor";
import "@ha/components/ha-config-navigation-list";
import { isNavigationClick } from "@ha/common/dom/is-navigation-click";
import { mainWindow } from "@ha/common/dom/get_main_window";
import { throttle } from "@ha/common/util/throttle";
import { showConfirmationDialog } from "@ha/dialogs/generic/show-dialog-box";
import { DirtyStateProviderMixin } from "@ha/mixins/dirty-state-provider-mixin";
import { KeyboardShortcutMixin } from "@ha/mixins/keyboard-shortcut-mixin";
import { consume } from "@ha/common/decorators/consume";
import { apiContext } from "@ha/data/context";
import type { HomeAssistant, HomeAssistantApi, Route } from "@ha/types";

import "../components/knx-configure-entity";
import "../components/knx-form";
import "../components/knx-project-device-tree";

import {
  createEntity,
  updateEntity,
  getEntityConfig,
  validateEntity,
} from "services/websocket.service";
import type {
  EntityData,
  EntityRegistryOptions,
  ErrorDescription,
  CreateEntityResult,
  SupportedPlatform,
} from "types/entity_data";

import { knxProjectContext } from "../data/knx-project-context";
import { entitiesByGroupContext } from "../data/knx-entities-by-group-context";
import type { EntitiesByGroupContextValue } from "../data/knx-entities-by-group-context";
import { getPlatformStyle, yamlModeShortcutHint } from "../utils/common";
import { setNestedValue } from "../utils/config-helper";
import { validDPTsForSchema } from "../utils/dpt";
import { clearCreatedEntity, setCreatedEntity } from "../utils/created-entity";
import { exitFlow, navigateInFlow, navigateToError } from "../utils/navigation";
import { extractValidationErrors, localizeValidationErrors } from "../utils/validation";
import { PreventUnsavedMixin } from "../mixins/prevent-unsaved-mixin";
import { KnxGroupAddressUsageProvider } from "../data/knx-group-address-usage-context";
import { dragDropContext, DragDropContext } from "../utils/drag-drop-context";
import { KNXLogger } from "../tools/knx-logger";
import type { KNX } from "../types/knx";
import type { SelectorSchema } from "../types/schema";
import type { KNXProject } from "../types/websocket";
import { consumeKnxLocalize } from "../localize/consume-knx-localize";
import type { KnxLocalizeFunc } from "../localize/localize";

const logger = new KNXLogger("knx-create-entity");

const ENTITIES_VIEW_PATH = "/knx/entities/view";

@customElement("knx-create-entity")
export class KNXCreateEntity extends DirtyStateProviderMixin<EntityData>()(
  PreventUnsavedMixin(KeyboardShortcutMixin(LitElement)),
) {
  @property({ type: Object }) public hass!: HomeAssistant;

  @consume({ context: apiContext, subscribe: true })
  private _api!: HomeAssistantApi;

  @property({ attribute: false }) public knx!: KNX;

  @state()
  @consumeKnxLocalize()
  private localize!: KnxLocalizeFunc;

  @property({ type: Object }) public route!: Route;

  @property({ type: Boolean, reflect: true }) public narrow!: boolean;

  @property({ type: String, attribute: "back-path" }) public backPath?: string;

  @state() private _config?: EntityData;

  @state() private _validationErrors?: ErrorDescription[];

  @state() private _validationBaseError?: string;

  @state() private _mode: "gui" | "yaml" = "gui";

  @state() private _yamlErrors?: string;

  @query("ha-alert") private _alertElement!: HTMLDivElement;

  @query("ha-yaml-editor") private _yamlEditor?: HaYamlEditor;

  private _intent?: "create" | "edit";

  // setting entityPlatform or entityId will trigger the load tasks and a rerender
  private entityPlatform?: string;

  private entityId?: string; // only used for "edit" intent

  @state()
  @state()
  @consume({ context: knxProjectContext, subscribe: true })
  private _projectData: KNXProject | null = null;

  @consume({ context: entitiesByGroupContext, subscribe: false })
  private _entitiesByGroupContext?: EntitiesByGroupContextValue | null;

  private _schemaLoadTask = new Task(this, {
    args: () => [this.entityPlatform] as const,
    task: async ([entityPlatform]) => {
      if (!entityPlatform) return;
      await this.knx.loadSchema(entityPlatform);
    },
  });

  private _entityConfigLoadTask = new Task(this, {
    args: () => [this.entityId] as const,
    task: async ([entityId]) => {
      if (!entityId) return;
      const { platform, data } = await getEntityConfig(this._api, entityId);
      this.entityPlatform = platform;
      // `knx-configure-entity` edits the config in place, so dirty state tracking needs its
      // own copy to compare against. Cloning also moves the config into this realm - the
      // panel runs in an iframe and `deepEqual` compares constructors, which differ there.
      this._config = deepClone(data);
      this._initDirtyTracking({ type: "deep" }, deepClone(data));
    },
  });

  /**
   * The config a new entity starts out with - `knx-configure-entity` applies url
   * parameters the same way, eg. when creating an entity from the project view,
   * so an untouched form doesn't count as changed. Entity suggestions pass a
   * complete config in the history state instead.
   */
  private _newEntityConfig(): EntityData {
    if (mainWindow.history.state?.entityData) {
      return deepClone(mainWindow.history.state.entityData) as EntityData;
    }
    const config = { entity: {}, knx: {} } as EntityData;
    const urlParams = new URLSearchParams(mainWindow.location.search);
    for (const [path, value] of urlParams.entries()) {
      setNestedValue(config, path, value, logger);
    }
    return config;
  }

  private _dragDropContextProvider = new ContextProvider(this, {
    context: dragDropContext,
    initialValue: new DragDropContext(() => {
      this._dragDropContextProvider.updateObservers();
    }),
  });

  private _groupAddressUsageProvider = new KnxGroupAddressUsageProvider(this, { type: "entity" });

  protected willUpdate(changedProperties: PropertyValues<this>) {
    super.willUpdate(changedProperties); // dirty state listeners are handled by the mixin
    if (changedProperties.has("route")) {
      const pathSegments = this.route.prefix.split("/");
      const intent = pathSegments[pathSegments.length - 1];
      if (intent === "create" || intent === "edit") {
        this._intent = intent;
      } else {
        logger.error("Unknown intent", intent);
        this._intent = undefined;
        return;
      }

      this._config = undefined; // clear config - eg. when `back` was used
      this._validationErrors = undefined; // clear validation errors - eg. when `back` was used
      this._validationBaseError = undefined;
      this._mode = "gui";
      this._yamlErrors = undefined;

      if (intent === "create") {
        // knx/entities/create -> path: ""; knx/entities/create/ -> path: "/"
        // knx/entities/create/light -> path: "/light"
        this.entityId = undefined; // clear entityId for create intent
        this._groupAddressUsageProvider.setExcludedEntityId(undefined);
        this.entityPlatform = this.route.path.split("/")[1];
        if (mainWindow.history.state?.entityData) {
          // unlike url parameters, `knx-configure-entity` can't apply this itself
          this._config = this._newEntityConfig();
        }
        this._initDirtyTracking({ type: "deep" }, this._newEntityConfig());
      } else if (intent === "edit") {
        // knx/entities/edit/light.living_room -> path: "/light.living_room"
        this.entityId = this.route.path.split("/")[1];
        this._groupAddressUsageProvider.setExcludedEntityId(this.entityId);
        // this.entityPlatform will be set from load task result - triggering the next load task
        this._initDirtyTracking({ type: "deep" }); // baseline is set from the loaded config
      }
    }
  }

  protected render(): TemplateResult {
    if (!this._intent) {
      return html` <hass-loading-screen></hass-loading-screen> `;
    }
    return this._intent === "edit" ? this._renderEdit() : this._renderCreate();
  }

  private _renderCreate(): TemplateResult {
    if (!this.entityPlatform) {
      return this._renderTypeSelection();
    }
    if (!this.knx.supportedPlatforms.includes(this.entityPlatform)) {
      logger.error("Unknown platform", this.entityPlatform);
      return this._renderTypeSelection();
    }
    return this._renderLoadSchema();
  }

  private _renderEdit(): TemplateResult {
    return this._entityConfigLoadTask.render({
      initial: () => html`
        <hass-loading-screen .message=${"Waiting to fetch entity data."}></hass-loading-screen>
      `,
      pending: () => html`
        <hass-loading-screen .message=${"Loading entity data."}></hass-loading-screen>
      `,
      error: (err) =>
        this._renderError(
          html`${this.localize("ui.card.common.entity_not_found")}: <code>${this.entityId}</code>`,
          err,
        ),
      complete: () => {
        if (!this.entityPlatform) {
          return this._renderError(
            html`${this.localize("ui.card.common.entity_not_found")}:
              <code>${this.entityId}</code>`,
            new Error("Entity platform unknown"),
          );
        }
        if (!this.knx.supportedPlatforms.includes(this.entityPlatform)) {
          return this._renderError(
            "Unsupported platform",
            "Unsupported platform: " + this.entityPlatform,
          );
        }
        return this._renderLoadSchema();
      },
    });
  }

  private _renderLoadSchema(): TemplateResult {
    return this._schemaLoadTask.render({
      initial: () => html`
        <hass-loading-screen .message=${"Waiting to fetch schema."}></hass-loading-screen>
      `,
      pending: () => html`
        <hass-loading-screen .message=${"Loading entity platform schema."}></hass-loading-screen>
      `,
      error: (err) => this._renderError("Error loading schema", err),
      complete: () => this._renderEntityConfig(this.entityPlatform!),
    });
  }

  private _renderError(errorContent: TemplateResult | string, error?: unknown): TemplateResult {
    logger.error("Error in create/edit entity", error);
    return html`
      <hass-subpage
        .narrow=${this.narrow!}
        .backPath=${this.backPath}
        .header=${this.localize("ui.panel.config.integrations.config_flow.error")}
      >
        <div class="content">
          <ha-alert alert-type="error"> ${errorContent} </ha-alert>
        </div>
      </hass-subpage>
    `;
  }

  private _renderTypeSelection(): TemplateResult {
    return html`
      <hass-subpage
        .narrow=${this.narrow!}
        .backPath=${this.backPath}
        .backCallback=${this._exitEntitiesFlow}
        .header=${this.localize("component.knx.config_panel.entities.create.title")}
      >
        <div class="type-selection" @click=${this._typeSelected}>
          ${
            this.knx.projectInfo
              ? html`
                  <ha-card outlined>
                    <h1 class="card-header suggestions-header">
                      ${this.localize("suggestions_title")}
                      <ha-label dense>${this.localize("suggestions_beta")}</ha-label>
                    </h1>
                    <div class="card-content">
                      ${this.localize("suggestions_type_selection_description")}
                    </div>
                    <div class="card-actions">
                      <ha-button @click=${this._navigateSuggestions}>
                        <ha-svg-icon slot="start" .path=${mdiAutoFix}></ha-svg-icon>
                        ${this.localize("suggestions_show")}
                      </ha-button>
                    </div>
                  </ha-card>
                `
              : nothing
          }
          <ha-card
            outlined
            .header=${this.localize(
              "component.knx.config_panel.entities.create.type_selection.header",
            )}
          >
            <!-- <p>Some help text</p> -->
            <ha-config-navigation-list
              .narrow=${this.narrow}
              .pages=${this.knx.supportedPlatforms.map((platform) => {
                const platformStyle = getPlatformStyle(platform);
                return {
                  name: this.localize(`component.${platform}.title`),
                  description: this.localize(
                    `component.knx.config_panel.entities.create.${platform}.description`,
                  ),
                  iconPath: platformStyle.iconPath,
                  iconColor: platformStyle.color,
                  path: `/knx/entities/create/${platform}`,
                };
              })}
              has-secondary
              .label=${this.localize(
                "component.knx.config_panel.entities.create.type_selection.header",
              )}
            ></ha-config-navigation-list>
          </ha-card>
        </div>
      </hass-subpage>
    `;
  }

  private _typeSelected(ev: MouseEvent) {
    // The type selection items are links - handle plain clicks here to replace the current
    // history entry instead of pushing a new one. Modifier clicks open a new tab as usual.
    // Unsaved changes are guarded by `PreventUnsavedMixin` before this is reached.
    const href = isNavigationClick(ev);
    if (!href) return;
    navigateInFlow(href);
  }

  private _backToTypeSelection = async () => {
    if (!(await this.promptDiscardChanges())) return;
    navigateInFlow("/knx/entities/create");
  };

  /** A suggestion opened in the editor is its own history entry above the suggestions. */
  private _backToSuggestions = async () => {
    if (!(await this.promptDiscardChanges())) return;
    exitFlow("/knx/entities/suggestions");
  };

  private _exitEntitiesFlow = async () => {
    if (!(await this.promptDiscardChanges())) return;
    exitFlow(ENTITIES_VIEW_PATH);
  };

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

  private _renderEntityConfig(platform: SupportedPlatform): TemplateResult {
    const create = this._intent === "create";
    const { knx: schema, registry: registrySchema } = this.knx.schema[platform]!;
    // back leads to where the form was opened from
    let backCallback = this._exitEntitiesFlow;
    if (create) {
      backCallback = mainWindow.history.state?.entityData
        ? this._backToSuggestions
        : this._backToTypeSelection;
    }

    return html`<hass-subpage
      .narrow=${this.narrow!}
      .backPath=${this.backPath}
      .backCallback=${backCallback}
      .scrollable=${this._mode === "gui"}
      .header=${
        create
          ? this.localize("component.knx.config_panel.entities.create.title")
          : `${this.localize("ui.common.edit")}: ${this.entityId}`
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
      <div class="content">
        <div class="entity-config ${this._mode === "yaml" ? "yaml-mode" : ""}">
          ${
            this._mode === "gui"
              ? html`
                  <knx-configure-entity
                    .hass=${this.hass}
                    .knx=${this.knx}
                    .platform=${platform}
                    .config=${this._config}
                    .schema=${schema}
                    .validationErrors=${this._validationErrors}
                    @knx-entity-configuration-changed=${this._configChanged}
                  >
                    ${this._renderValidationAlert()}
                    ${create ? this._renderRegistry(registrySchema) : nothing}
                  </knx-configure-entity>
                `
              : html`
                  ${this._renderValidationAlert()}
                  <ha-yaml-editor
                    .defaultValue=${this._config}
                    @value-changed=${this._yamlChanged}
                    @dragover=${this._yamlDragOver}
                    @drop=${this._yamlDrop}
                  ></ha-yaml-editor>
                  <p class="yaml-hint">
                    ${this.localize("component.knx.config_panel.entities.create.yaml.mode_hint")}
                  </p>
                `
          }
          <ha-button
            class="fab"
            size="l"
            @click=${create ? this._entityCreate : this._entityUpdate}
            ?disabled=${this._config === undefined || !!this._yamlErrors}
          >
            <ha-svg-icon slot="start" .path=${create ? mdiPlus : mdiFloppy}></ha-svg-icon>
            ${create ? this.localize("ui.common.create") : this.localize("ui.common.save")}
          </ha-button>
        </div>
        ${
          this._projectData
            ? html` <div class="panel">
                <knx-project-device-tree
                  .data=${this._projectData}
                  .validDPTs=${validDPTsForSchema(schema, this.knx.dptMetadata)}
                ></knx-project-device-tree>
              </div>`
            : nothing
        }
      </div>
    </hass-subpage>`;
  }

  private _backendLocalizeRegistry = (path: string) => {
    const key = `component.knx.config_panel.entities.create._.registry.${path}` as const;
    // descriptions are optional - a missing one renders empty instead of being reported
    return path.endsWith(".description") ? this.localize(key) : this.localize(key);
  };

  /** Options for the registry entry of a new entity - only if the backend has a schema for them. */
  private _renderRegistry(schema?: SelectorSchema[]): TemplateResult | typeof nothing {
    if (!schema?.length) return nothing;
    const deviceArea = this._takesDeviceArea();
    return html`<ha-card outlined slot="registry" class="registry-card">
      <h1 class="card-header">
        ${this.localize("component.knx.config_panel.entities.create._.registry.title")}
      </h1>
      <p class="card-content">
        ${this.localize("component.knx.config_panel.entities.create._.registry.description")}
      </p>
      <knx-form
        .key=${"registry"}
        .hass=${this.hass}
        .knx=${this.knx}
        .config=${this._config?.registry ?? {}}
        .schema=${deviceArea ? schema.filter((item) => item.type !== "knx_area") : schema}
        .validationErrors=${extractValidationErrors(
          extractValidationErrors(this._validationErrors, "data"),
          "registry",
        )}
        .backendLocalize=${this._backendLocalizeRegistry}
        @knx-form-config-changed=${this._registryChanged}
      ></knx-form>
      ${
        deviceArea
          ? html`<p class="registry-hint">
              ${this.localize("ui.dialogs.entity_registry.editor.use_device_area_required", {
                link: this.localize("ui.dialogs.entity_registry.editor.change_device_area_link"),
              })}
            </p>`
          : nothing
      }
    </ha-card>`;
  }

  /** An entity named after its device takes the area of the device - Core refuses an own one. */
  private _takesDeviceArea(): boolean {
    const entity = this._config?.entity;
    return !!entity?.device_info && !entity.name;
  }

  /** The config to send - without an area for a new entity that takes the one of its device. */
  private _newEntityData(): EntityData {
    const config = this._config!;
    if (!config.registry?.area || !this._takesDeviceArea()) return config;
    const { area, ...registry } = config.registry;
    return { ...config, registry };
  }

  private _registryChanged(ev: CustomEvent<{ value: EntityRegistryOptions }>) {
    ev.stopPropagation();
    // an untouched form has no config yet
    this._config ??= this._newEntityConfig();
    if (Object.keys(ev.detail.value).length) {
      this._config.registry = ev.detail.value;
    } else {
      delete this._config.registry;
    }
    this._configEdited();
  }

  private _renderValidationAlert(): TemplateResult | typeof nothing {
    if (!this._validationBaseError) {
      return nothing;
    }
    return html`<ha-alert slot="knx-validation-error" alert-type="error">
      <details>
        <summary><b>Validation error</b></summary>
        <p>Base error: ${this._validationBaseError}</p>
        ${
          this._validationErrors?.map(
            (err) =>
              html`<p>${err.code ?? "invalid"}: ${err.message} in ${err.path?.join(" / ")}</p>`,
          ) ?? nothing
        }
      </details>
    </ha-alert>`;
  }

  private _configChanged(ev) {
    ev.stopPropagation();
    logger.debug("configChanged", ev.detail);
    this._config = ev.detail;
    this._configEdited();
  }

  private _configEdited() {
    // edited in place - the registry options depend on its device and name
    this.requestUpdate();
    // `knx-configure-entity` edits the config in place, so track a snapshot of it
    this._updateDirtyState(deepClone(this._config!));
    if (this._validationErrors) {
      this._entityValidate();
    }
  }

  /** Ctrl/Cmd+Shift+Y switches between the form and the YAML editor, like HA's editors. */
  protected supportedShortcutsInInput(): SupportedShortcuts {
    return { Y: () => this._toggleMode() };
  }

  private _toggleMode = async () => {
    if (this._mode === "yaml") {
      if (this._yamlErrors) {
        const confirmed = await showConfirmationDialog(this, {
          text: `${this.localize("component.knx.config_panel.entities.create.yaml.yaml_error")} ${this._yamlErrors}`,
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
    this._config = ev.detail.value as EntityData;
    this._updateDirtyState(this._config);
    if (this._validationErrors) {
      this._entityValidate();
    }
  }

  private _yamlDragOver = (ev: DragEvent) => {
    if (!ev.dataTransfer?.types.includes("text/group-address")) return;
    ev.preventDefault(); // required for `drop` to fire
    ev.dataTransfer.dropEffect = "copy";
  };

  private _yamlDrop = (ev: DragEvent) => {
    const ga = ev.dataTransfer?.getData("text/group-address");
    if (!ga) return;
    ev.preventDefault();
    ev.stopPropagation();
    const view = this._yamlEditor?.codemirror;
    if (!view) return;
    const pos =
      view.posAtCoords({ x: ev.clientX, y: ev.clientY }) ?? view.state.selection.main.head;
    view.dispatch({ changes: { from: pos, insert: ga }, selection: { anchor: pos + ga.length } });
    view.focus();
  };

  private _entityValidate = throttle(() => {
    logger.debug("validate", this._config);
    if (this._config === undefined || this.entityPlatform === undefined) return;
    validateEntity(this._api, {
      platform: this.entityPlatform,
      data: this._newEntityData(),
    })
      .then((createEntityResult) => {
        this._handleValidationError(createEntityResult, false);
      })
      .catch((err) => {
        logger.error("validateEntity", err);
        navigateToError(err);
      });
  }, 250);

  private _entityCreate(ev) {
    ev.stopPropagation();
    if (this._config === undefined || this.entityPlatform === undefined) {
      logger.error("No config found.");
      return;
    }
    createEntity(this._api, {
      platform: this.entityPlatform,
      data: this._newEntityData(),
    })
      .then(async (createEntityResult) => {
        if (this._handleValidationError(createEntityResult, true)) return;
        logger.debug("Successfully created entity", createEntityResult.entity_id);
        this._markDirtyStateClean();
        this._entitiesByGroupContext?.reload();
        if (createEntityResult.entity_id) {
          // the entities list marks the row of the new entity
          setCreatedEntity(createEntityResult.entity_id);
        }
        await exitFlow(ENTITIES_VIEW_PATH);
        if (mainWindow.location.pathname !== ENTITIES_VIEW_PATH) {
          // left to another page - eg. the suggestions the editor was opened from
          clearCreatedEntity();
        }
      })
      .catch((err) => {
        logger.error("Error creating entity", err);
        navigateToError(err);
      });
  }

  private _entityUpdate(ev) {
    ev.stopPropagation();
    if (
      this._config === undefined ||
      this.entityId === undefined ||
      this.entityPlatform === undefined
    ) {
      logger.error("No config found.");
      return;
    }
    updateEntity(this._api, {
      platform: this.entityPlatform,
      entity_id: this.entityId,
      data: this._config,
    })
      .then((createEntityResult) => {
        if (this._handleValidationError(createEntityResult, true)) return;
        logger.debug("Successfully updated entity", this.entityId);
        this._markDirtyStateClean();
        this._entitiesByGroupContext?.reload();
        exitFlow(ENTITIES_VIEW_PATH);
      })
      .catch((err) => {
        logger.error("Error updating entity", err);
        navigateToError(err);
      });
  }

  private _handleValidationError(
    result: CreateEntityResult,
    final: boolean,
  ): result is Extract<CreateEntityResult, { success: false }> {
    // return true if validation error; scroll to alert if final
    if (result.success === false) {
      logger.warn("Validation error", result);
      this._validationErrors = localizeValidationErrors(this.localize.optional, result.errors);
      this._validationBaseError = result.error_base;
      if (final) {
        setTimeout(() => this._alertElement.scrollIntoView({ behavior: "smooth" }));
      }
      return true;
    }
    this._validationErrors = undefined;
    this._validationBaseError = undefined;
    logger.debug("Validation passed", result.entity_id);
    return false;
  }

  private _navigateSuggestions() {
    navigateInFlow("/knx/entities/suggestions");
  }

  static styles = css`
    hass-loading-screen {
      --app-header-background-color: var(--sidebar-background-color);
      --app-header-text-color: var(--sidebar-text-color);
    }

    .type-selection {
      margin: 20px auto 80px;
      max-width: 720px;
    }

    ha-card {
      overflow: hidden; /* don't cover rounded corner border by content */
    }

    /* slotted below the cards of knx-configure-entity - styled like them */
    .registry-card {
      display: block;
      margin-bottom: 24px;
      padding: 16px;

      & p {
        color: var(--secondary-text-color);
      }

      & .registry-hint {
        margin: 8px 0 0;
      }
    }

    .suggestions-header {
      display: flex;
      align-items: center;
      gap: 8px;

      & ha-label {
        --ha-label-background-color: var(--primary-color);
        --ha-label-background-opacity: 0.2;
        text-transform: uppercase;
      }
    }

    @media screen and (max-width: 600px) {
      .panel {
        display: none;
      }
    }

    .content {
      display: flex;
      flex-direction: row;
      height: 100%;
      width: 100%;

      & > .entity-config {
        flex-grow: 1;
        flex-shrink: 1;
        height: 100%;
        overflow-y: scroll;
      }

      & > .entity-config.yaml-mode {
        display: flex;
        flex-direction: column;
        overflow-y: hidden;
        position: relative;
      }

      & > .panel {
        flex-grow: 0;
        flex-shrink: 3;
        width: 480px;
        min-width: 280px;
      }
    }

    knx-configure-entity {
      display: block;
      margin: 20px auto 40px; /* leave 80px space for fab */
      max-width: 720px;
    }

    ha-yaml-editor {
      flex-grow: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      --code-mirror-height: 100%;
    }

    .yaml-hint {
      margin: 8px 16px;
      padding-right: 140px; /* keep every wrapped line clear of the floating fab */
      color: var(--secondary-text-color);
      font-size: var(--ha-font-size-s, 12px);
    }

    ha-alert {
      display: block;
      margin: 20px auto;
      max-width: 720px;

      & summary {
        padding: 10px;
      }
    }

    .yaml-mode ha-alert {
      margin: 20px 16px 16px;
      max-width: none;
    }

    ha-button.fab {
      /* not slot="fab" to move out of panel */
      float: right;
      margin-right: calc(16px + env(safe-area-inset-right));
      margin-bottom: 40px;
      z-index: 1;
    }

    .yaml-mode ha-button.fab {
      /* floats above the yaml editor; .yaml-hint reserves a right-side gutter so it's never covered */
      float: none;
      position: absolute;
      right: calc(16px + env(safe-area-inset-right));
      bottom: 16px;
      margin: 0;
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-create-entity": KNXCreateEntity;
  }
}
