import type { TemplateResult, PropertyValues } from "lit";
import { LitElement, html, css, nothing } from "lit";
import { customElement, property, state } from "lit/decorators";

import type { Connection, HassEntityState, UnsubscribeFunc } from "home-assistant-js-websocket";

import { consumeEntityState } from "@ha/common/decorators/consume-context-entry";
import { ConnectionSubscriptionController } from "@ha/data/connection-subscription-controller";

import { subscribeRenderTemplate } from "@ha/data/ws-templates";

import { KNXLogger } from "../tools/knx-logger";
import { consumeKnxLocalize } from "../localize/consume-knx-localize";
import type { KnxLocalizeFunc } from "../localize/localize";

const logger = new KNXLogger("knx-expose-template-preview");

/** A template and the `value` variable it is rendered with. */
interface RenderedTemplate {
  template: string;
  value: unknown;
}

@customElement("knx-expose-template-preview")
export class KnxExposeTemplatePreview extends LitElement {
  private static readonly _DEBOUNCE_INTERVAL_MS = 750;

  @property({ attribute: false }) public entityId!: string;

  @property({ attribute: false }) public attribute?: string;

  @property({ attribute: false }) public valueTemplate?: string;

  @state() private _templateResult?: string;

  @state() private _error?: string;

  @state() private _typingIndicator = false;

  /** What the preview is subscribed to; replaced to subscribe again. */
  @state() private _renderedTemplate?: RenderedTemplate;

  @state()
  @consumeEntityState({ entityIdPath: ["entityId"] })
  private _stateObj?: HassEntityState | null;

  @state()
  @consumeKnxLocalize()
  private localize!: KnxLocalizeFunc;

  private _updateDebounceHandle?: number;

  private _lastTemplateUpdateAt = 0;

  constructor() {
    super();
    // Subscribed while connected, and again for every new `_renderedTemplate`.
    new ConnectionSubscriptionController(this, {
      enabled: () => !!this._renderedTemplate,
      key: () => this._renderedTemplate,
      subscribe: (connection) => this._subscribeTemplate(connection, this._renderedTemplate!),
    });
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._clearUpdateDebounce();
  }

  /** The `value` variable of the template: the state of the entity, or one of its attributes. */
  private get _stateOrAttribute(): unknown {
    return this._valueOf(this._stateObj);
  }

  private _valueOf(stateObj: HassEntityState | null | undefined): unknown {
    return this.attribute ? stateObj?.attributes[this.attribute] : stateObj?.state || "";
  }

  protected willUpdate(changedProperties: PropertyValues) {
    if (changedProperties.has("valueTemplate")) {
      this._scheduleTemplateUpdateTyping();
    } else if (
      changedProperties.has("entityId") ||
      // to update value variable for template calculation
      changedProperties.has("attribute") ||
      // the entity is updated for other attributes too - only a new value needs a new result
      (changedProperties.has("_stateObj") &&
        this._valueOf(changedProperties.get("_stateObj")) !== this._stateOrAttribute)
    ) {
      this._rateLimitTemplateUpdate();
    }
  }

  /**
   * Replaces what the preview is subscribed to, so it always reflects the latest template text
   * and current input value.
   */
  private _updateValueTemplate() {
    this._templateResult = undefined;
    if (!this.valueTemplate) {
      this._renderedTemplate = undefined;
      this._typingIndicator = false;
      this._error = undefined;
      return;
    }
    logger.debug("Updating value template", this.valueTemplate, this._stateOrAttribute);
    this._renderedTemplate = { template: this.valueTemplate, value: this._stateOrAttribute };
  }

  private async _subscribeTemplate(
    connection: Connection,
    rendered: RenderedTemplate,
  ): Promise<UnsubscribeFunc> {
    // A replaced subscription can still answer until it is unsubscribed.
    const isCurrent = () => rendered === this._renderedTemplate;
    try {
      return await subscribeRenderTemplate(
        connection,
        (result) => {
          if (!isCurrent()) {
            return;
          }

          if ("error" in result) {
            logger.error("Template render error", result.error);
            this._templateResult = undefined;
            this._error = `Error rendering template: ${result.error}`;
            return;
          }
          this._error = undefined;
          this._templateResult = result.result;
        },
        {
          template: rendered.template,
          timeout: 3,
          report_errors: true,
          variables: { value: rendered.value },
        },
      );
    } catch (err) {
      if (isCurrent()) {
        logger.error("Template subscription error", err);
        this._templateResult = undefined;
        this._error =
          err instanceof Error
            ? err.message
            : this.localize("ui.panel.config.tools.tabs.templates.unknown_error_template");
      }
      return () => undefined;
    }
  }

  /**
   * When the template itself changes, we want to wait until the user stops
   * typing before refreshing the preview and show a typing indicator.
   */
  private _scheduleTemplateUpdateTyping(): void {
    this._queueTemplateUpdate(KnxExposeTemplatePreview._DEBOUNCE_INTERVAL_MS);
    this._typingIndicator = true;
  }

  /**
   * Entity or attribute changes should usually refresh immediately, but they still
   * respect the active debounce window and the minimum interval between updates.
   */
  private _rateLimitTemplateUpdate(): void {
    if (this._updateDebounceHandle !== undefined) {
      return;
    }

    const elapsed = Date.now() - this._lastTemplateUpdateAt;
    if (elapsed >= KnxExposeTemplatePreview._DEBOUNCE_INTERVAL_MS) {
      this._triggerTemplateUpdate();
      return;
    }
    this._queueTemplateUpdate(KnxExposeTemplatePreview._DEBOUNCE_INTERVAL_MS - elapsed);
  }

  /**
   * A queued update collapses repeated requests into a single refresh, regardless
   * of whether it came from typing debounce or post-update rate limiting.
   */
  private _queueTemplateUpdate(delay: number): void {
    this._clearUpdateDebounce();
    this._updateDebounceHandle = window.setTimeout(() => {
      this._updateDebounceHandle = undefined;
      this._triggerTemplateUpdate();
    }, delay);
  }

  /**
   * Records when the real subscription refresh starts so subsequent callers can
   * enforce the shared minimum interval between template updates.
   */
  private _triggerTemplateUpdate(): void {
    this._lastTemplateUpdateAt = Date.now();
    this._typingIndicator = false;
    this._updateValueTemplate();
  }

  private _clearUpdateDebounce(): void {
    if (this._updateDebounceHandle === undefined) {
      return;
    }
    window.clearTimeout(this._updateDebounceHandle);
    this._updateDebounceHandle = undefined;
  }

  private _toRawValueString(value: unknown): string {
    if (value === null || value === undefined) return "None";
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }

  protected render(): TemplateResult | typeof nothing {
    return this.valueTemplate
      ? html`<div class="container">
          ${
            this._error
              ? html`<div class="error">
                  ${this.localize("ui.panel.config.integrations.config_flow.error")}: ${this._error}
                </div>`
              : html`<div class="preview">
                  ${this.localize("ui.panel.config.integrations.config_flow.preview")}
                  <code class="value-preview">
                    value: ${this._toRawValueString(this._stateOrAttribute)}</code
                  >
                  ${
                    this._typingIndicator
                      ? html`<span class="typing-indicator" aria-hidden="true">…</span>`
                      : nothing
                  }
                  <div class="template-result">
                    <code>${this._toRawValueString(this._templateResult)}</code>
                  </div>
                </div>`
          }
        </div>`
      : nothing;
  }

  static styles = css`
    .container {
      background-color: var(--secondary-background-color);
      border-radius: 4px;
      margin-top: 8px;
      padding: 8px;
    }
    .error {
      color: var(--error-color);
    }
    .preview {
      color: var(--secondary-text-color);
    }
    .value-preview {
      margin-inline: 12px;
      color: var(--primary-text-color);
    }
    .typing-indicator {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 1.4rem;
      height: 0.7rem;
      border: 1px solid var(--divider-color);
      border-radius: 999px;
      background-color: var(--secondary-background-color);
      font-size: 0.75rem;
      line-height: 1;
      vertical-align: middle;
    }
    .template-result {
      margin-top: 4px;
      margin-left: 20px;
      color: var(--primary-text-color);
      overflow-wrap: break-word;
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-expose-template-preview": KnxExposeTemplatePreview;
  }
}
