import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators";
import { Task } from "@lit/task";
import type { TemplateResult } from "lit";

import "@ha/components/ha-alert";
import "@ha/components/ha-button";
import "@ha/components/ha-dialog-footer";
import "@ha/components/ha-markdown";
import "@ha/components/ha-dialog";
import "@ha/layouts/hass-loading-screen";

import { DialogMixin } from "@ha/dialogs/dialog-mixin";
import { consume } from "@ha/common/decorators/consume";
import { apiContext } from "@ha/data/context";
import type { HomeAssistant, HomeAssistantApi } from "@ha/types";

import { getTimeServerConfig, updateTimeServerConfig } from "../services/websocket.service";
import "../components/knx-group-address-selector";
import type { KNX } from "../types/knx";
import type { TimeServerData, ErrorDescription, CreateEntityResult } from "../types/entity_data";
import { KNXLogger } from "../tools/knx-logger";
import {
  extractValidationErrors,
  getValidationError,
  localizeValidationErrors,
} from "../utils/validation";
import { consumeKnxLocalize } from "../localize/consume-knx-localize";
import type { KnxLocalizeFunc } from "../localize/localize";

const logger = new KNXLogger("time-server-dialog");

export interface KnxTimeServerDialogParams {
  hass: HomeAssistant;
  knx: KNX;
}

@customElement("knx-time-server-dialog")
export class KnxTimeServerDialog extends DialogMixin<KnxTimeServerDialogParams>(LitElement) {
  @property({ attribute: false }) public knx!: KNX;

  @state()
  @consumeKnxLocalize()
  private localize!: KnxLocalizeFunc;

  @state() private _data?: TimeServerData;

  @state() private _errors?: ErrorDescription[];

  public hass!: HomeAssistant; // no need for @property here - save rendering cycles

  @consume({ context: apiContext, subscribe: true })
  private _api!: HomeAssistantApi;

  private _backendLocalize = (key: string) => {
    const fullKey = `component.knx.config_panel.dialogs.time_server.${key}` as const;
    // Form descriptions are optional (some fields have none on purpose), so look them up
    // via localize.optional: a missing one renders empty instead of being reported.
    return key.endsWith(".description") ? this.localize.optional(fullKey) : this.localize(fullKey);
  };

  private _loadConfigTask = new Task(this, {
    args: () => [],
    task: async () => {
      this._errors = undefined;
      this._data = await getTimeServerConfig(this._api);
      logger.debug("getTimeServerConfig", this._data);
    },
  });

  public connectedCallback() {
    super.connectedCallback();

    if (this.params) {
      this.hass = this.params.hass;
      this.knx = this.params.knx;
    }
  }

  private _save(): void {
    // Send update using the TimeServerData shape
    const payload: TimeServerData = this._data ?? {};
    logger.debug("updateTimeServerConfig request", payload);
    updateTimeServerConfig(this._api, payload)
      .then((res: CreateEntityResult) => {
        logger.debug("updateTimeServerConfig response", res);
        if (!res.success) {
          // backend validation errors
          this._errors = localizeValidationErrors(this.localize.optional, res.errors ?? []);
          return;
        }
        // success
        this._errors = undefined;
        this.closeDialog();
      })
      .catch((err) => {
        logger.error("updateTimeServerConfig error", err);
        // show as general error in validation area
        this._errors = [{ path: [], message: String(err), code: "exception" }];
      });
  }

  private _addressChanged(ev: CustomEvent<{ value?: { write?: string } }>): void {
    const target = ev.target as HTMLElement & {
      key?: keyof TimeServerData;
    };
    const key = target.key;
    const write = ev.detail.value?.write;
    if (!key) {
      return;
    }

    const newData: TimeServerData = { ...(this._data ?? {}) };
    if (write) {
      newData[key] = { write };
    } else {
      delete newData[key];
    }
    this._data = newData;
    logger.debug("timeServerConfig changed", { key, write, data: this._data });
  }

  protected render() {
    if (!this.params) {
      return nothing;
    }

    return html`
      <ha-dialog open @closed=${this.closeDialog} .headerTitle=${this._backendLocalize("title")}>
        <ha-markdown
          class="description"
          breaks
          .content=${this._backendLocalize("description")}
        ></ha-markdown>
        ${this._loadConfigTask.render({
          initial: () => html`
            <hass-loading-screen
              no-toolbar
              narrow
              .message=${"Loading time server configuration."}
            ></hass-loading-screen>
          `,
          pending: () => html`
            <hass-loading-screen
              no-toolbar
              narrow
              .message=${"Loading time server configuration."}
            ></hass-loading-screen>
          `,
          complete: () => this._renderContent(),
          error: (err) => this._renderError(err),
        })}
      </ha-dialog>
    `;
  }

  private _renderError(err: unknown): TemplateResult {
    return html`
      <ha-alert alert-type="error"> Error loading configuration: ${String(err)} </ha-alert>
    `;
  }

  private _renderContent(): TemplateResult {
    const baseError = getValidationError(this._errors);
    return html`
      ${baseError ? html`<ha-alert alert-type="error"> ${baseError.message} </ha-alert>` : nothing}

      <knx-group-address-selector
        .knx=${this.knx}
        .label=${this._backendLocalize("time.label")}
        .key=${"time"}
        .options=${{ write: { required: false }, validDPTs: [{ main: 10, sub: 1 }] }}
        .config=${this._data?.time ?? {}}
        .validationErrors=${extractValidationErrors(this._errors, "time")}
        .localizeFunction=${this._backendLocalize}
        @value-changed=${this._addressChanged}
      ></knx-group-address-selector>

      <knx-group-address-selector
        .knx=${this.knx}
        .label=${this._backendLocalize("date.label")}
        .key=${"date"}
        .options=${{ write: { required: false }, validDPTs: [{ main: 11, sub: 1 }] }}
        .config=${this._data?.date ?? {}}
        .validationErrors=${extractValidationErrors(this._errors, "date")}
        .localizeFunction=${this._backendLocalize}
        @value-changed=${this._addressChanged}
      ></knx-group-address-selector>

      <knx-group-address-selector
        .knx=${this.knx}
        .label=${this._backendLocalize("datetime.label")}
        .key=${"datetime"}
        .options=${{ write: { required: false }, validDPTs: [{ main: 19, sub: 1 }] }}
        .config=${this._data?.datetime ?? {}}
        .validationErrors=${extractValidationErrors(this._errors, "datetime")}
        .localizeFunction=${this._backendLocalize}
        @value-changed=${this._addressChanged}
      ></knx-group-address-selector>

      <ha-dialog-footer slot="footer">
        <ha-button slot="secondaryAction" appearance="plain" @click=${this.closeDialog}>
          ${this.localize("ui.common.cancel")}
        </ha-button>
        <ha-button slot="primaryAction" @click=${this._save}>
          ${this.localize("ui.common.save")}
        </ha-button>
      </ha-dialog-footer>
    `;
  }

  static styles = css`
    .description {
      margin: 0 0 8px 0;
      color: var(--secondary-text-color);
    }

    knx-group-address-selector {
      display: block;
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-time-server-dialog": KnxTimeServerDialog;
  }
}
