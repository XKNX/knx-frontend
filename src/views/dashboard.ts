import {
  mdiAlertCircleOutline,
  mdiCheck,
  mdiCloseCircleOutline,
  mdiCogOutline,
  mdiEmailArrowRight,
  mdiLanConnect,
  mdiFileImportOutline,
  mdiClockOutline,
  mdiHelpCircleOutline,
} from "@mdi/js";
import { LitElement, html, css, nothing } from "lit";
import { customElement, property, state } from "lit/decorators";
import { map } from "lit/directives/map";
import type { HassEntityState } from "home-assistant-js-websocket";
import memoize from "memoize-one";
import { ConnectionSubscriptionController } from "@ha/data/connection-subscription-controller";

import { consume } from "@ha/common/decorators/consume";
import { consumeEntityState } from "@ha/common/decorators/consume-context-entry";
import { fireEvent } from "@ha/common/dom/fire_event";
import "@ha/components/ha-card";
import "@ha/components/ha-icon-button";
import "@ha/components/ha-icon-next";
import "@ha/components/item/ha-list-item-button";
import "@ha/components/list/ha-list-base";
import "@ha/components/list/ha-list-nav";
import "@ha/components/ha-svg-icon";
import {
  apiContext,
  configContext,
  devicesContext,
  entitiesContext,
  uiContext,
} from "@ha/data/context";
import { fetchIntegrationManifest } from "@ha/data/integration";
import "@ha/layouts/hass-subpage";
import { showConfigFlowDialog } from "@ha/dialogs/config-flow/show-dialog-config-flow";
import { showOptionsFlowDialog } from "@ha/dialogs/config-flow/show-dialog-options-flow";
import { subscribeConfigEntries } from "@ha/data/config_entries";
import type { ConfigEntry } from "@ha/data/config_entries";
import type { HomeAssistant, HomeAssistantApi } from "@ha/types";
import { documentationUrlForVersion } from "@ha/util/documentation-url";
import { brandsUrl } from "@ha/util/brands-url";

import { showKnxProjectUploadDialog } from "../dialogs/show-knx-project-upload-dialog";
import { showKnxTimeServerDialog } from "../dialogs/show-knx-time-server-dialog";
import { showKnxSendDialog } from "../dialogs/show-knx-send-dialog";
import type { KnxPageNavigation, KnxTranslationKey } from "../types/navigation";
import type { KNX } from "../types/knx";
import { knxMainTabs } from "../knx-router";
import { KNXLogger } from "../tools/knx-logger";
import { deviceFromIdentifier } from "../utils/device";
import { clearListSearches } from "../utils/list-search";
import { consumeKnxLocalize } from "../localize/consume-knx-localize";
import type { KnxLocalizeFunc } from "../localize/localize";

const logger = new KNXLogger("knx-dashboard");

export const getConnectionStatus = (
  configState: ConfigEntry["state"],
  sensorState?: string,
): "connected" | "disconnected" | "unavailable" => {
  if (configState !== "loaded") return "unavailable";
  if (sensorState === "unavailable") return "disconnected";
  // The connected_since sensor is available only while the KNX bus is connected.
  if (sensorState && sensorState !== "unknown") return "connected";
  return "unavailable";
};

/** One of the action buttons below the navigation list. */
interface DashboardButton {
  /** Root key; `.title` and `.description` below it name the button. */
  translationKey: KnxTranslationKey;
  click: () => void;
  iconPath: string;
  iconColor: string;
  validConfigEntryStates: Set<string>;
}

@customElement("knx-dashboard")
export class KnxDashboard extends LitElement {
  @property({ attribute: false }) public hass!: HomeAssistant;

  @consume({ context: apiContext, subscribe: true })
  private _api!: HomeAssistantApi;

  @property({ attribute: false }) public knx!: KNX;

  @state()
  @consumeKnxLocalize()
  private localize!: KnxLocalizeFunc;

  @property({ type: Boolean }) public narrow = false;

  @state() private _configEntryState: ConfigEntry["state"] | "unknown" = "unknown";

  @state()
  @consume({ context: uiContext, subscribe: true, transform: ({ themes }) => themes?.darkMode })
  private _darkMode?: boolean;

  @state()
  @consume({ context: configContext, subscribe: true, transform: ({ auth }) => auth.data.hassUrl })
  private _hassUrl!: string;

  // The registries the interface device and its sensors are looked up in.
  @state()
  @consume({ context: devicesContext, subscribe: true })
  private _devices?: HomeAssistant["devices"];

  @state()
  @consume({ context: entitiesContext, subscribe: true })
  private _entities?: HomeAssistant["entities"];

  @state()
  @consume({ context: configContext, subscribe: true, transform: ({ config }) => config.version })
  private _haVersion!: string;

  @state()
  @consumeEntityState({ entityIdPath: ["_interface", "connectionSensorId"] })
  private _connectionSensor?: HassEntityState | null;

  @state()
  @consumeEntityState({ entityIdPath: ["_interface", "addressSensorId"] })
  private _addressSensor?: HassEntityState | null;

  /** The interface device of the config entry and the entity IDs of its status sensors. */
  private _getInterface = memoize(
    (devices: HomeAssistant["devices"], entities: HomeAssistant["entities"], entryId: string) => {
      const device = deviceFromIdentifier(devices, `_${entryId}_interface`);
      const sensorId = (translationKey: string): string | undefined =>
        Object.values(entities).find(
          (entity) =>
            entity.platform === "knx" &&
            entity.device_id === device?.id &&
            entity.translation_key === translationKey,
        )?.entity_id;
      return {
        device,
        connectionSensorId: sensorId("connected_since"),
        addressSensorId: sensorId("individual_address"),
      };
    },
  );

  private get _interface() {
    // read by the state decorators above as soon as the dashboard is connected
    if (!this._devices || !this._entities || !this.knx) return undefined;
    return this._getInterface(this._devices, this._entities, this.knx.config_entry.entry_id);
  }

  constructor() {
    super();
    // Subscribed only while the dashboard is connected.
    new ConnectionSubscriptionController(this, {
      // The connection belongs to the parent window, so its promises fail the controller's
      // `instanceof Promise` check. `async` wraps them in a promise of this window.
      subscribe: async (connection) =>
        subscribeConfigEntries(connection, (updates) => {
          const newState = updates.find((update) => update.entry.domain === "knx")?.entry.state;
          if (newState && newState !== this._configEntryState) {
            logger.debug("KNX dashboard config entry state update", newState);
            this._configEntryState = newState;
          }
        }),
    });
  }

  public connectedCallback(): void {
    super.connectedCallback();
    // a list opened from here is a new visit
    clearListSearches();
  }

  private _getPages(): KnxPageNavigation[] {
    // optional on purpose: pages fall back to their built-in name and description.
    return knxMainTabs(!!this.knx.projectInfo).map((page) => ({
      ...page,
      name: this.localize.optional(page.translationKey) || page.name,
      description: this.localize.optional(page.descriptionTranslationKey) || page.description,
    }));
  }

  private _localizeStatus(
    key: "connected" | "disconnected" | "address",
    replace?: Record<string, string>,
  ): string {
    return this.localize(`component.knx.config_panel.dashboard.status.${key}`, replace);
  }

  private _buttonItems: DashboardButton[] = [
    {
      translationKey: "component.knx.config_panel.dashboard.send",
      click: this._openSendDialog,
      iconPath: mdiEmailArrowRight,
      iconColor: "var(--purple-color)",
      validConfigEntryStates: new Set(["loaded"]),
    },
    {
      translationKey: "component.knx.config_panel.dashboard.options_flow",
      iconPath: mdiCogOutline,
      iconColor: "var(--indigo-color)",
      click: this._openOptionFlow,
      validConfigEntryStates: new Set(["loaded"]),
    },
    {
      translationKey: "component.knx.config_panel.dashboard.time_server",
      click: this._openTimeServerDialog,
      iconPath: mdiClockOutline,
      iconColor: "var(--blue-color)",
      validConfigEntryStates: new Set(["loaded"]),
    },
    {
      translationKey: "component.knx.config_panel.dashboard.project_upload",
      click: this._openProjectUploadDialog,
      iconPath: mdiFileImportOutline,
      iconColor: "var(--teal-color)",
      validConfigEntryStates: new Set(["loaded"]),
    },
    {
      translationKey: "component.knx.config_panel.dashboard.connection_flow",
      iconPath: mdiLanConnect,
      iconColor: "var(--green-color)",
      click: this._openReconfigureFlow,
      validConfigEntryStates: new Set(["loaded", "not_loaded"]),
    },
  ];

  private _openSendDialog() {
    showKnxSendDialog(this, { hass: this.hass, knx: this.knx });
  }

  private _openOptionFlow() {
    showOptionsFlowDialog(this, this.knx.config_entry);
  }

  private _openProjectUploadDialog() {
    showKnxProjectUploadDialog(this, { hass: this.hass, knx: this.knx });
  }

  private _openTimeServerDialog() {
    showKnxTimeServerDialog(this, { hass: this.hass, knx: this.knx });
  }

  private async _openReconfigureFlow() {
    showConfigFlowDialog(this, {
      startFlowHandler: this.knx.config_entry.domain,
      manifest: await fetchIntegrationManifest(this._api, this.knx.config_entry.domain),
      entryId: this.knx.config_entry.entry_id,
      dialogClosedCallback: (params) => {
        if (params?.flowFinished) {
          fireEvent(this, "knx-reload");
        }
      },
    });
  }

  protected render() {
    const interfaceDevice = this._interface?.device;
    const status = getConnectionStatus(
      this._configEntryState === "unknown" ? this.knx.config_entry.state : this._configEntryState,
      this._connectionSensor?.state,
    );
    const statusIcon =
      status === "connected"
        ? mdiCheck
        : status === "disconnected"
          ? mdiCloseCircleOutline
          : mdiAlertCircleOutline;
    const address = this._addressSensor?.state;
    const hasAddress =
      status === "connected" &&
      address &&
      address !== "unavailable" &&
      address !== "unknown" &&
      address !== "0.0.0";
    const interfaceName = interfaceDevice?.name_by_user || interfaceDevice?.name;
    const hasStatusDetail = Boolean(hasAddress || (interfaceDevice && interfaceName));
    const statusDetailContent = html`
      ${
        interfaceDevice && interfaceName
          ? html`<span class="interface">
              <a href=${`/config/devices/device/${interfaceDevice.id}`} title=${interfaceName}
                >${interfaceName}</a
              >
            </span>`
          : nothing
      }
      ${
        hasAddress
          ? html`<span class="address"
              >${interfaceDevice && interfaceName ? "· " : nothing}${this._localizeStatus(
                "address",
                {
                  address,
                },
              )}</span
            >`
          : nothing
      }
    `;

    return html`
      <hass-subpage .narrow=${this.narrow} header="KNX" back-path="/config/connectivity">
        <ha-icon-button
          slot="toolbar-icon"
          .path=${mdiHelpCircleOutline}
          .label=${this.localize("ui.panel.config.integrations.config_flow.open_documentation")}
          .href=${documentationUrlForVersion(this._haVersion, "/integrations/knx")}
          target="_blank"
          rel="noopener noreferrer"
        ></ha-icon-button>
        <div class="container">
          <ha-card class="content network-status">
            <div class="card-content">
              <div class="heading">
                <div class="icon ${status}" aria-hidden="true">
                  <ha-svg-icon .path=${statusIcon}></ha-svg-icon>
                </div>
                <div class="details">
                  <span class="status-heading" role="status"
                    >${
                      status === "unavailable"
                        ? this.localize("state.default.unavailable")
                        : this._localizeStatus(status)
                    }</span
                  >
                  ${
                    hasStatusDetail
                      ? html`<br /><small class="status-detail"
                            ><span class="status-detail-content"
                              >${statusDetailContent}</span
                            ></small
                          >`
                      : nothing
                  }
                </div>
                <img
                  class="logo"
                  alt="KNX"
                  crossorigin="anonymous"
                  referrerpolicy="no-referrer"
                  src=${brandsUrl(
                    { domain: "knx", type: "icon", darkOptimized: this._darkMode },
                    this._hassUrl,
                  )}
                />
              </div>
            </div>
          </ha-card>
          <ha-card class="nav-card">
            <div class="card-content">
              <ha-list-nav>
                ${map(
                  this._getPages(),
                  (page: KnxPageNavigation) => html`
                    <ha-list-item-button href=${page.path}>
                      <div
                        slot="start"
                        class="icon-background"
                        .style=${`background-color: ${page.iconColor}`}
                      >
                        <ha-svg-icon
                          .path=${page.iconPath}
                          .secondaryPath=${page.iconSecondaryPath}
                          .viewBox=${page.iconViewBox}
                        ></ha-svg-icon>
                      </div>
                      <span slot="headline">${page.name}</span>
                      <span slot="supporting-text">${page.description}</span>
                      <ha-icon-next slot="end"></ha-icon-next>
                    </ha-list-item-button>
                  `,
                )}
              </ha-list-nav>
            </div>
          </ha-card>
          <ha-card class="nav-card">
            <div class="card-content">
              <ha-list-base>
                ${map(
                  this._buttonItems,
                  (item: DashboardButton) =>
                    html` <ha-list-item-button
                      @click=${item.click}
                      ?disabled=${!item.validConfigEntryStates.has(this._configEntryState)}
                    >
                      <div
                        slot="start"
                        class="icon-background"
                        .style=${`background-color: ${item.iconColor}`}
                      >
                        <ha-svg-icon .path=${item.iconPath}></ha-svg-icon>
                      </div>
                      <span slot="headline">${this.localize(`${item.translationKey}.title`)}</span>
                      <span slot="supporting-text"
                        >${this.localize(`${item.translationKey}.description`)}</span
                      >
                    </ha-list-item-button>`,
                )}
              </ha-list-base>
            </div>
          </ha-card>
        </div>
      </hass-subpage>
    `;
  }

  static styles = css`
    .container {
      padding: var(--ha-space-2) var(--ha-space-4) var(--ha-space-4);
    }
    ha-card {
      margin: 0px auto var(--ha-space-4);
      max-width: 600px;
      overflow: hidden;
    }
    .content {
      margin-top: var(--ha-space-6);
    }
    .nav-card .card-content {
      padding: 0;
    }
    .network-status div.heading {
      display: flex;
      align-items: center;
      column-gap: var(--ha-space-4);
    }
    .network-status div.heading .logo {
      height: 40px;
      width: 40px;
      margin-inline-start: auto;
      object-fit: contain;
    }
    .network-status div.heading .icon {
      position: relative;
      border-radius: var(--ha-border-radius-2xl);
      width: var(--ha-space-10);
      height: var(--ha-space-10);
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      flex-shrink: 0;
      --icon-color: var(--primary-color);
    }
    .network-status div.heading .icon.connected {
      --icon-color: var(--success-color);
    }
    .network-status div.heading .icon.disconnected {
      --icon-color: var(--error-color);
    }
    .network-status div.heading .icon.unavailable {
      --icon-color: var(--warning-color);
    }
    .network-status div.heading .icon::before {
      display: block;
      content: "";
      position: absolute;
      inset: 0;
      background-color: var(--icon-color, var(--primary-color));
      opacity: 0.2;
    }
    .network-status div.heading .icon ha-svg-icon {
      color: var(--icon-color, var(--primary-color));
      width: var(--ha-space-6);
      height: var(--ha-space-6);
    }
    .network-status div.heading .details {
      font-size: var(--ha-font-size-xl);
      font-weight: var(--ha-font-weight-normal);
      line-height: var(--ha-line-height-condensed);
      color: var(--primary-text-color);
      min-width: 0;
      flex: 1;
    }
    .network-status small {
      font-size: var(--ha-font-size-m);
      font-weight: var(--ha-font-weight-normal);
      line-height: var(--ha-line-height-condensed);
      letter-spacing: 0.25px;
      color: var(--secondary-text-color);
    }
    .network-status .status-detail {
      white-space: nowrap;
    }
    .status-detail-content {
      display: inline-flex;
      max-width: 100%;
      gap: var(--ha-space-1);
    }
    .status-detail .interface {
      display: inline-flex;
      min-width: 0;
    }
    .status-detail .interface a {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .status-detail .address {
      flex: none;
    }
    .status-detail a {
      color: var(--primary-color);
      text-decoration: underline;
    }
    @media (max-width: 480px) {
      .network-status div.heading {
        position: relative;
      }
      .network-status div.heading .logo {
        position: absolute;
        inset-inline-end: 0;
        top: 0;
        width: var(--ha-space-6);
        height: var(--ha-space-6);
      }
      .status-heading {
        display: inline-block;
        max-width: calc(100% - var(--ha-space-8));
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        vertical-align: bottom;
      }
    }
    .icon-background ha-svg-icon {
      height: 24px;
      width: 24px;
      display: block;
      padding: 8px;
      color: #fff;
    }
    .icon-background {
      border-radius: var(--ha-border-radius-circle);
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-dashboard": KnxDashboard;
  }
}
