import { LitElement, html, css, nothing } from "lit";
import type { PropertyValues, TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators";
import { classMap } from "lit/directives/class-map";

import { fireEvent } from "@ha/common/dom/fire_event";
import "@ha/components/ha-checkbox";
import "@ha/components/ha-selector/ha-selector";
import "@ha/components/ha-switch";

import { getValidationError } from "../utils/validation";
import { numberRangeHelper } from "../utils/format";
import type { ErrorDescription } from "../types/entity_data";
import type { KnxHaSelector } from "../types/schema";
import { consumeKnxLocalize } from "../localize/consume-knx-localize";
import type { KnxLocalizeFunc } from "../localize/localize";

const CLEARABLE_SELECTORS = ["area", "device_class", "state_class", "unit_of_measurement"];

@customElement("knx-selector-row")
export class KnxSelectorRow extends LitElement {
  @property() public key!: string;

  @property({ attribute: false }) public selector!: KnxHaSelector;

  @property() public value?: any;

  @property({ attribute: false }) public context?: Record<string, unknown>;

  @property({ attribute: false }) public validationErrors?: ErrorDescription[];

  @property({ attribute: false }) public localizeFunction: (key: string) => string = (
    key: string,
  ) => key;

  @state() private _enabled = true;

  @state()
  @consumeKnxLocalize()
  private localize!: KnxLocalizeFunc;

  private _haSelectorValue: any = null;

  private _inlineSelector = false;

  private _optionalBooleanSelector = false;

  // Optional pickers can be emptied themselves - no switch to enable them
  private _optionalClearableSelector = false;

  private _selectorHelper?: string;

  protected willUpdate(_changedProperties: PropertyValues): void {
    if (_changedProperties.has("selector") || _changedProperties.has("key")) {
      const isRequired = !!this.selector.required;
      const isBoolean = "boolean" in this.selector.selector;
      const isNumber = "number" in this.selector.selector;

      // Inline selector only for required boolean/number
      this._inlineSelector = isRequired && (isBoolean || isNumber);

      // Optional boolean uses a single switch not 2 (enable and value switch)
      this._optionalBooleanSelector = !isRequired && isBoolean;

      this._optionalClearableSelector =
        !isRequired && CLEARABLE_SELECTORS.some((type) => type in this.selector.selector);

      if (this._optionalBooleanSelector) {
        // no explicit default (undefined) -> default to false
        const defaultBool = !!this.selector.default;
        // Only write the non-default value, otherwise undefined
        this._haSelectorValue = !defaultBool;
        // switch should represent the actually used value (written or default)
        this._enabled = this.value ?? defaultBool;
      } else {
        // For required or non-boolean selectors: enabled unless optional and unset
        this._enabled = isRequired || this._optionalClearableSelector || this.value !== undefined;
        // apply default value if available or no value is set yet
        // TODO: consider also using suggested_value ?
        this._haSelectorValue = this.value ?? this.selector.default ?? null;
      }

      // selector specific helper text
      const numberSelector =
        "number" in this.selector.selector ? this.selector.selector.number : undefined;
      this._selectorHelper =
        numberSelector?.mode === "box"
          ? numberRangeHelper(numberSelector.min, numberSelector.max)
          : undefined;
    }
  }

  protected render(): TemplateResult {
    const invalid = getValidationError(this.validationErrors);
    // localize.optional on purpose: values without a translation fall back to their label.
    const haSelector = this._optionalBooleanSelector
      ? nothing
      : html`<ha-selector
          class=${classMap({ "newline-selector": !this._inlineSelector })}
          .selector=${this.selector.selector}
          .disabled=${!this._enabled}
          .required=${!this._optionalClearableSelector}
          .placeholder=${this.selector.placeholder}
          .value=${this._haSelectorValue}
          .context=${this.context}
          .localizeValue=${this.localize.optional}
          .helper=${this._selectorHelper}
          @value-changed=${this._valueChange}
        ></ha-selector>`;

    return html`
      <div class="body">
        <div class="text">
          <p class="heading ${classMap({ invalid: !!invalid })}">
            ${this.localizeFunction(`${this.key}.label`)}
          </p>
          <p class="description">${this.localizeFunction(`${this.key}.description`)}</p>
        </div>
        ${
          !this.selector.required && !this._optionalClearableSelector // TODO: && (this.selector.default !== undefined)  // since default is applied in schema anyway? test this!
            ? html`<ha-selector
                class="optional-switch"
                .selector=${{ boolean: {} }}
                .value=${this._enabled}
                @value-changed=${this._toggleEnabled}
              ></ha-selector>`
            : nothing
        }
        ${
          // inline selector is never optional, so optional-switch and this can't be shown together
          this._inlineSelector ? haSelector : nothing
        }
      </div>
      ${
        this._inlineSelector || !this._enabled // hide disabled optional selector
          ? nothing
          : haSelector
      }
      ${this._enabled ? html`<slot></slot>` : nothing}
      ${invalid ? html`<p class="invalid-message">${invalid.message}</p>` : nothing}
    `;
  }

  private _toggleEnabled(ev: Event) {
    ev.stopPropagation();
    this._enabled = !this._enabled;
    this._propagateValue();
  }

  private _valueChange(ev: CustomEvent<{ value: any }>) {
    ev.stopPropagation();
    this._haSelectorValue = ev.detail.value;
    this._propagateValue();
  }

  private _propagateValue() {
    if (this._optionalBooleanSelector) {
      // For optional boolean, write the non-default value or remove the key (undefined)
      fireEvent(this, "value-changed", {
        value: this._enabled === this._haSelectorValue ? this._haSelectorValue : undefined,
      });
      return;
    }
    if (this._optionalClearableSelector) {
      // emptying the picker removes the key, like disabling a selector does
      fireEvent(this, "value-changed", { value: this._haSelectorValue || undefined });
      return;
    }
    fireEvent(this, "value-changed", { value: this._enabled ? this._haSelectorValue : undefined });
  }

  static styles = css`
    :host {
      display: block;
      padding: 8px 16px 8px 0;
      border-top: 1px solid var(--divider-color);
    }
    .newline-selector {
      display: block;
      padding-top: 8px;
    }
    .body {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      row-gap: 8px;
    }
    .body > * {
      flex-grow: 1;
    }
    .text {
      flex-basis: 260px; /* min size of text - if inline selector is too big it will be pushed to next row */
    }
    .heading {
      margin: 0;
    }
    .description {
      margin: 0;
      display: block;
      padding-top: 4px;
      font-family: var(
        --mdc-typography-body2-font-family,
        var(--mdc-typography-font-family, Roboto, sans-serif)
      );
      -webkit-font-smoothing: antialiased;
      font-size: var(--mdc-typography-body2-font-size, 0.875rem);
      font-weight: var(--mdc-typography-body2-font-weight, 400);
      line-height: normal;
      color: var(--secondary-text-color);
    }

    .invalid {
      color: var(--error-color);
    }
    .invalid-message {
      font-size: 0.75rem;
      color: var(--error-color);
      padding-left: 16px;
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-selector-row": KnxSelectorRow;
  }
}
