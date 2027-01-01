import "@home-assistant/webawesome/dist/components/divider/divider";
import type { TemplateResult } from "lit";
import { html, LitElement, nothing } from "lit";
import { customElement, query, state } from "lit/decorators";
import type { HASSDomEvent } from "@ha/common/dom/fire_event";
import "@ha/components/ha-dropdown";
import type { HaDropdown, HaDropdownSelectEvent } from "@ha/components/ha-dropdown";
import "@ha/components/ha-dropdown-item";
import "@ha/components/ha-svg-icon";

import type { IconOverflowMenuItem } from "./knx-icon-overflow-menu";

/**
 * One dropdown shared by all rows of a data table.
 *
 * A view renders this once next to its table. Rows render
 * `<knx-icon-overflow-menu shared>`, which shows only a button and fires
 * `knx-row-menu-toggle`; this element catches that event on the view and opens at the
 * button. This is Home Assistant's pattern for row menus since 2026.12
 * (home-assistant/frontend#57021), kept in one place instead of in every view.
 */
@customElement("knx-row-overflow-menu")
export class KnxRowOverflowMenu extends LitElement {
  @state() private _items?: IconOverflowMenuItem[];

  @query("ha-dropdown") private _dropdown?: HaDropdown;

  private _opening = false;

  private _eventSource?: EventTarget;

  public connectedCallback(): void {
    super.connectedCallback();
    // the view this element is rendered in; row events bubble up to it
    const root = this.getRootNode();
    this._eventSource = root instanceof ShadowRoot ? root.host : root;
    this._eventSource.addEventListener("knx-row-menu-toggle", this._handleToggle);
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._eventSource?.removeEventListener("knx-row-menu-toggle", this._handleToggle);
  }

  private _handleToggle = (ev: Event) => {
    const { anchor, items } = (ev as HASSDomEvent<HASSDomEvents["knx-row-menu-toggle"]>).detail;
    this.toggle(anchor, items);
  };

  /** Opens the menu at `anchor`, or closes it if it is already open there. */
  public toggle(anchor: HTMLElement, items: IconOverflowMenuItem[]): void {
    if (!this._dropdown) {
      return;
    }
    if (this._dropdown.anchorElement === anchor) {
      this._dropdown.anchorElement = undefined;
      return;
    }
    this._opening = true;
    this._dropdown.anchorElement = anchor;
    this._items = items;
    this._dropdown.open = true;
  }

  protected render(): TemplateResult {
    return html`
      <ha-dropdown
        @wa-select=${this._handleSelect}
        @wa-after-show=${this._opened}
        @wa-after-hide=${this._closed}
      >
        ${
          this._items?.map((item, index) =>
            item.divider
              ? html`<wa-divider></wa-divider>`
              : html`<ha-dropdown-item
                  .value=${String(index)}
                  .disabled=${!!item.disabled}
                  variant=${item.warning ? "danger" : "default"}
                >
                  <ha-svg-icon slot="icon" .path=${item.path}></ha-svg-icon>
                  ${item.label}
                </ha-dropdown-item>`,
          ) ?? nothing
        }
      </ha-dropdown>
    `;
  }

  private _handleSelect = (ev: HaDropdownSelectEvent) => {
    this._items?.[Number(ev.detail.item.value)]?.action();
  };

  private _opened = () => {
    this._opening = false;
  };

  private _closed = () => {
    // changing the anchorElement triggers a close event, ignore it
    if (this._opening || !this._dropdown) {
      return;
    }
    this._dropdown.anchorElement = undefined;
    this._items = undefined;
  };
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-row-overflow-menu": KnxRowOverflowMenu;
  }
}
