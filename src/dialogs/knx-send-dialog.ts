import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators";

import "@ha/components/ha-alert";
import "@ha/components/ha-button";
import "@ha/components/ha-dialog-footer";
import "@ha/components/ha-markdown";
import "@ha/components/ha-adaptive-dialog";
import "@ha/layouts/hass-loading-screen";

import { consume } from "@ha/common/decorators/consume";
import { apiContext } from "@ha/data/context";
import { DialogMixin } from "@ha/dialogs/dialog-mixin";
import type { HomeAssistant, HomeAssistantApi } from "@ha/types";

import "../components/knx-group-address-selector";
import "../components/knx-payload-selector";
import "../components/knx-selector-row";
import type { PayloadConfigValue } from "../components/knx-payload-selector";
import { KnxGroupAddressUsageProvider } from "../data/knx-group-address-usage-context";
import type { GASchema } from "../types/entity_data";
import type { KnxReadResponse } from "../types/websocket";
import type { KNX } from "../types/knx";
import { KNXLogger } from "../tools/knx-logger";
import { setNestedValue } from "../utils/config-helper";
import { TelegramDictFormatter } from "../utils/format";
import { showToast } from "../utils/toast";
import { consumeKnxLocalize } from "../localize/consume-knx-localize";
import type { KnxLocalizeFunc } from "../localize/localize";

const logger = new KNXLogger("knx-send-dialog");

export interface KnxSendDialogParams {
  hass: HomeAssistant;
  knx: KNX;
}
export interface KnxSendData {
  ga?: GASchema;
  data?: PayloadConfigValue;
  response?: boolean;
}

/**
 * Values of the last read or write, so the dialog reopens prefilled and sending to the
 * same address a few times in a row needs no repeated search. Kept in memory only:
 * it lives as long as the panel is loaded and starts empty after a page reload.
 */
let lastUsedData: KnxSendData | undefined;

@customElement("knx-send-dialog")
export class KnxSendDialog extends DialogMixin<KnxSendDialogParams>(LitElement) {
  @property({ attribute: false }) public knx!: KNX;

  @state()
  @consumeKnxLocalize()
  private localize!: KnxLocalizeFunc;

  // A copy, so edits in this dialog do not change what the next one starts with.
  @state() private _data: KnxSendData = structuredClone(lastUsedData) ?? {};

  public hass!: HomeAssistant; // no need for @property here - save rendering cycles

  @consume({ context: apiContext, subscribe: true })
  private _api!: HomeAssistantApi;

  constructor() {
    super();
    // lets the group address selector show which entities and exposes use the address
    new KnxGroupAddressUsageProvider(this);
  }

  private _backendLocalize = (key: string, replace?: Record<string, string>) => {
    const fullKey = `component.knx.config_panel.dialogs.send.${key}` as const;
    // Form descriptions are optional (some fields have none on purpose), so look them up
    // via localize.optional: a missing one renders empty instead of being reported.
    return key.endsWith(".description")
      ? this.localize.optional(fullKey, replace)
      : this.localize(fullKey, replace);
  };

  public connectedCallback() {
    super.connectedCallback();

    if (this.params) {
      this.hass = this.params.hass;
      this.knx = this.params.knx;
    }
  }

  protected render() {
    if (!this.params) {
      return nothing;
    }

    return html`
      <ha-adaptive-dialog
        open
        @closed=${this.closeDialog}
        .headerTitle=${this._backendLocalize("title")}
      >
        <ha-markdown
          class="description"
          breaks
          .content=${this._backendLocalize("description")}
        ></ha-markdown>
        <knx-group-address-selector
          autofocus
          .knx=${this.knx}
          .label=${this.localize("component.knx.config_panel.common.group_address")}
          .key=${"ga"}
          .options=${{
            write: { required: true },
            passive: false,
            dptClasses: ["numeric", "enum", "string", "complex"],
            dptFollowsGroupAddress: true,
          }}
          .config=${this._data.ga ?? {}}
          .localizeFunction=${this._backendLocalize}
          @value-changed=${this._selectorChanged}
        ></knx-group-address-selector>
        <knx-payload-selector
          .knx=${this.knx}
          .key=${"data"}
          .dpt=${this._data.ga?.dpt}
          .gaKey=${"ga"}
          .value=${this._data.data}
          .localizeFunction=${this._backendLocalize}
          @value-changed=${this._selectorChanged}
        ></knx-payload-selector>
        <knx-selector-row
          .key=${"response"}
          .selector=${
            {
              type: "ha_selector",
              name: "response",
              selector: {
                boolean: {},
              },
            } as any
          }
          .value=${this._data.response}
          .localizeFunction=${this._backendLocalize}
          @value-changed=${this._selectorChanged}
        ></knx-selector-row>
        <ha-dialog-footer slot="footer">
          <ha-button slot="secondaryAction" appearance="plain" @click=${this.closeDialog}>
            ${this.localize("ui.common.cancel")}
          </ha-button>
          <ha-button
            slot="primaryAction"
            appearance="accent"
            @click=${this._read}
            ?disabled=${!this._data.ga?.write}
          >
            ${this._backendLocalize("read_button")}
          </ha-button>
          <ha-button
            slot="primaryAction"
            appearance="accent"
            @click=${this._send}
            ?disabled=${!this._data.ga?.write || !this._data.data}
          >
            ${this._backendLocalize("write_button")}
          </ha-button>
        </ha-dialog-footer>
      </ha-adaptive-dialog>
    `;
  }

  private _selectorChanged(ev: CustomEvent<{ value?: { write?: string } }>) {
    ev.stopPropagation();
    const target = ev.target as HTMLElement & {
      key?: keyof KnxSendData;
    };
    const key = target.key;
    if (!key) {
      return;
    }
    const value = ev.detail.value;
    setNestedValue(this._data, key, value, logger);
    logger.debug(`Config updated: ${key}`, this._data);
    this.requestUpdate();
  }

  private async _read(_ev: CustomEvent) {
    logger.debug("Reading value", this._data);
    if (!this._data.ga?.write) {
      logger.warn("No group address to read from", this._data);
      return;
    }
    const address = this._data.ga.write;
    lastUsedData = structuredClone(this._data);
    this.closeDialog();
    let result: { response?: KnxReadResponse };
    try {
      result = await this._api.callService("knx", "read", { address }, undefined, true, true);
    } catch (err) {
      // callService already shows the error (e.g. no response received) in a toast.
      logger.debug("Read failed", err);
      return;
    }
    const response = result.response!;
    logger.debug("Read response", response);
    showToast(this, {
      message: this._backendLocalize("read_response", {
        address,
        source: response.source_name
          ? `${response.source} (${response.source_name})`
          : response.source,
        value:
          TelegramDictFormatter.valueWithUnit(response) || TelegramDictFormatter.payload(response),
      }),
    });
  }

  private _send(_ev: CustomEvent) {
    logger.debug("Sending value", this._data);
    if (!this._data.ga?.write) {
      logger.warn("No group address to send to", this._data);
      return;
    }
    if (!this._data.data) {
      logger.warn("No data to send", this._data);
      return;
    }
    const serviceData = {};
    serviceData["address"] = this._data.ga.write;
    if (this._data.data.value !== undefined && !!this._data.ga.dpt) {
      serviceData["payload"] = this._data.data.value;
      serviceData["type"] = this._data.ga.dpt;
    } else {
      serviceData["payload"] = this._rawPayloadForSendService(this._data.data);
    }
    if (serviceData["payload"] === undefined) {
      logger.warn("No payload to send", this._data);
      return;
    }
    serviceData["response"] = !!this._data.response;
    lastUsedData = structuredClone(this._data);
    this._api.callService("knx", "send", serviceData, undefined, true, false);
    this.closeDialog();
  }

  private _rawPayloadForSendService({
    payload,
    payload_length,
  }: PayloadConfigValue): number | number[] | undefined {
    if (payload === undefined) return undefined;
    if (payload_length === undefined) return undefined;
    if (typeof payload !== "string" || !payload.startsWith("0x")) return undefined;

    const hexString = payload.slice(2); // Remove the "0x" prefix
    if (payload_length === 0) {
      return parseInt(hexString, 16);
    }
    const byteArray: number[] = [];
    for (let i = 0; i < hexString.length; i += 2) {
      byteArray.push(parseInt(hexString.slice(i, i + 2), 16));
    }
    return byteArray;
  }

  static styles = css`
    .description {
      margin: 0 0 8px 0;
      color: var(--secondary-text-color);
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-send-dialog": KnxSendDialog;
  }
}
