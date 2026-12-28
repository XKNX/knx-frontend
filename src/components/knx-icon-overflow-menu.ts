import "@home-assistant/webawesome/dist/components/divider/divider";
import { mdiDotsVertical } from "@mdi/js";
import type { TemplateResult } from "lit";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators";
import { consumeLocalize } from "@ha/common/decorators/consume-context-entry";
import type { HASSDomCurrentTargetEvent } from "@ha/common/dom/fire_event";
import { fireEvent } from "@ha/common/dom/fire_event";
import { stopPropagation } from "@ha/common/dom/stop_propagation";
import type { LocalizeFunc } from "@ha/common/translations/localize";
import { haStyle } from "@ha/resources/styles";
import "@ha/components/ha-dropdown";
import "@ha/components/ha-dropdown-item";
import "@ha/components/ha-icon-button";
import "@ha/components/ha-svg-icon";
import "@ha/components/ha-tooltip";

export interface IconOverflowMenuItem {
  [key: string]: any;
  path: string;
  label: string;
  narrowOnly?: boolean;
  disabled?: boolean;
  tooltip?: string;
  action: () => any;
  warning?: boolean;
  divider?: boolean;
}

/**
 * Minimum width of a data table's `overflow-menu` column on wide screens. The table reserves
 * room for a single button, so more of them would cover the end of the column before.
 *
 * Icon buttons are 48px wide; 16px is the inline end padding of the last cell.
 */
export const iconMenuColumnWidth = (buttons: number): string => `${buttons * 48 + 16}px`;

/**
 * Icon buttons on wide screens, a dropdown behind a "more" button on narrow ones.
 *
 * Carried over from Home Assistant's `ha-icon-overflow-menu`, which upstream removed in
 * 2026.12 (home-assistant/frontend#57034) once its own data tables shared one dropdown
 * across their rows.
 */
@customElement("knx-icon-overflow-menu")
export class KnxIconOverflowMenu extends LitElement {
  @state()
  @consumeLocalize()
  private _localize!: LocalizeFunc;

  @property({ type: Array }) public items: IconOverflowMenuItem[] = [];

  @property({ type: Boolean }) public narrow = false;

  /**
   * Narrow only: render just the "more" button and let the view's single
   * `knx-row-overflow-menu` show the items. For menus repeated in every table row.
   */
  @property({ type: Boolean }) public shared = false;

  @property() public label?: string;

  protected render(): TemplateResult | typeof nothing {
    if (this.items.length === 0) {
      return nothing;
    }
    if (this.narrow && this.shared) {
      return html`<ha-icon-button
        .label=${this.label ?? this._localize("ui.common.overflow_menu")}
        .path=${mdiDotsVertical}
        @click=${this._toggleSharedMenu}
      ></ha-icon-button>`;
    }
    return html`
      ${
        this.narrow
          ? html` <!-- Collapsed representation for small screens -->
              <ha-dropdown @wa-show=${this._handleIconOverflowMenuOpened} @click=${stopPropagation}>
                <ha-icon-button
                  .label=${this.label ?? this._localize("ui.common.overflow_menu")}
                  .path=${mdiDotsVertical}
                  slot="trigger"
                ></ha-icon-button>

                ${this.items.map((item) =>
                  item.divider
                    ? html`<wa-divider></wa-divider>`
                    : html`<ha-dropdown-item
                        ?disabled=${item.disabled}
                        @click=${item.action}
                        variant=${item.warning ? "danger" : "default"}
                      >
                        <ha-svg-icon slot="icon" .path=${item.path}></ha-svg-icon>
                        ${item.label}
                      </ha-dropdown-item>`,
                )}
              </ha-dropdown>`
          : html`
              <!-- Icon representation for big screens -->
              ${this.items.map((item) =>
                item.narrowOnly
                  ? nothing
                  : item.divider
                    ? html`<div role="separator"></div>`
                    : html`<ha-tooltip .disabled=${!item.tooltip} .for="icon-button-${item.label}"
                          >${item.tooltip ?? ""} </ha-tooltip
                        ><ha-icon-button
                          .id="icon-button-${item.label}"
                          @click=${item.action}
                          .label=${item.label}
                          .path=${item.path}
                          ?disabled=${item.disabled}
                        ></ha-icon-button> `,
              )}
            `
      }
    `;
  }

  private _toggleSharedMenu(ev: HASSDomCurrentTargetEvent<HTMLElement>) {
    fireEvent(this, "knx-row-menu-toggle", { anchor: ev.currentTarget, items: this.items });
  }

  protected _handleIconOverflowMenuOpened(e) {
    e.stopPropagation();
  }

  static get styles() {
    return [
      haStyle,
      css`
        :host {
          display: flex;
          justify-content: flex-end;
          cursor: initial;
        }
        div[role="separator"] {
          border-right: 1px solid var(--divider-color);
          width: 1px;
        }
      `,
    ];
  }
}

declare global {
  // for fire event
  interface HASSDomEvents {
    "knx-row-menu-toggle": { anchor: HTMLElement; items: IconOverflowMenuItem[] };
  }

  interface HTMLElementTagNameMap {
    "knx-icon-overflow-menu": KnxIconOverflowMenu;
  }
}
