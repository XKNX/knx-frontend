import { css, html, LitElement, nothing } from "lit";
import type { TemplateResult } from "lit";
import { customElement, property, query, state } from "lit/decorators";

import "@ha/components/ha-dropdown";
import type { HaDropdownSelectEvent } from "@ha/components/ha-dropdown";
import "@ha/components/ha-dropdown-item";
import "@ha/components/ha-picker-field";
import type { HaPickerField } from "@ha/components/ha-picker-field";
// declares the `selected` event
import "@ha/components/ha-select";
import "@ha/components/ha-svg-icon";
import { fireEvent } from "@ha/common/dom/fire_event";
import type { HomeAssistant } from "@ha/types";

import type { SupportedPlatform } from "../types/entity_data";
import { getPlatformStyle } from "../utils/common";

/**
 * A select of entity platforms showing their icons - in its items and for the selected one.
 * `ha-select` has no icon for its value.
 *
 * @fires selected - `detail.value` is the platform chosen
 */
@customElement("knx-platform-select")
export class KnxPlatformSelect extends LitElement {
  @property({ attribute: false }) public hass!: HomeAssistant;

  @property({ attribute: false }) public platforms: SupportedPlatform[] = [];

  @property() public value?: SupportedPlatform;

  @property() public label?: string;

  @property({ type: Boolean }) public required = false;

  @property({ type: Boolean }) public disabled = false;

  @state() private _opened = false;

  @query("ha-picker-field") private _triggerField!: HaPickerField;

  protected override render() {
    if (this.disabled) {
      return this._renderField();
    }
    return html`
      <ha-dropdown
        placement="bottom"
        @wa-select=${this._handleSelect}
        @wa-show=${this._handleShow}
        @wa-hide=${this._handleHide}
      >
        ${this._renderField()}
        ${this.platforms.map(
          (platform) => html`
            <ha-dropdown-item .value=${platform} .selected=${platform === this.value}>
              ${this._renderIcon(platform, "icon")} ${this._platformLabel(platform)}
            </ha-dropdown-item>
          `,
        )}
      </ha-dropdown>
    `;
  }

  private _renderField(): TemplateResult {
    return html`
      <ha-picker-field
        slot="trigger"
        class=${this._opened ? "opened" : ""}
        hide-clear-icon
        .label=${this.label}
        .value=${this.value ? this._platformLabel(this.value) : undefined}
        .required=${this.required}
        .disabled=${this.disabled}
      >
        ${this.value ? this._renderIcon(this.value, "start") : nothing}
      </ha-picker-field>
    `;
  }

  private _renderIcon(platform: SupportedPlatform, slot: string): TemplateResult {
    const platformStyle = getPlatformStyle(platform);
    return html`
      <ha-svg-icon
        slot=${slot}
        .path=${platformStyle.iconPath}
        style="color: ${platformStyle.color};"
      ></ha-svg-icon>
    `;
  }

  private _platformLabel(platform: SupportedPlatform): string {
    return this.hass.localize(`component.${platform}.title`) || platform;
  }

  private _handleSelect(ev: HaDropdownSelectEvent<SupportedPlatform>) {
    ev.stopPropagation();
    const value = ev.detail.item.value;
    if (value === this.value) return;
    fireEvent(this, "selected", { value });
  }

  private _handleShow() {
    this.style.setProperty("--select-menu-width", `${this._triggerField.offsetWidth}px`);
    this._opened = true;
  }

  private _handleHide() {
    this._opened = false;
  }

  static styles = css`
    :host {
      position: relative;
    }

    ha-picker-field.opened {
      --mdc-text-field-idle-line-color: var(--primary-color);
    }

    ha-dropdown::part(menu) {
      min-width: var(--select-menu-width);
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-platform-select": KnxPlatformSelect;
  }
}
