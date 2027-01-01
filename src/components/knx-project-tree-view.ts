import type { TemplateResult } from "lit";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property } from "lit/decorators";
import { classMap } from "lit/directives/class-map";
import memoize from "memoize-one";

import { fireEvent } from "@ha/common/dom/fire_event";

import type { GroupRange, KNXProject } from "../types/websocket";
import { KNXLogger } from "../tools/knx-logger";
import { getSelectableRanges } from "../utils/group-ranges";

const logger = new KNXLogger("knx-project-tree-view");

declare global {
  // for fire event
  interface HASSDomEvents {
    "knx-group-range-selection-changed": GroupRangeSelectionChangedEvent;
  }
}

export interface GroupRangeSelectionChangedEvent {
  selectedRanges: string[];
}

@customElement("knx-project-tree-view")
export class KNXProjectTreeView extends LitElement {
  @property({ attribute: false }) data!: KNXProject;

  @property({ attribute: false }) multiselect = false;

  /** Keys of the selected ranges. Updated by user interaction before notifying the page. */
  @property({ attribute: false }) selectedRanges: string[] = [];

  private _selectableRanges = memoize(getSelectableRanges);

  protected render(): TemplateResult {
    return html`<div class="ha-tree-view">${this._recurseData(this.data.group_ranges)}</div>`;
  }

  protected _recurseData(data: Record<string, GroupRange>, level = 0): TemplateResult {
    const childTemplates = Object.entries(data).map(([key, groupRange]) => {
      const hasSubRange = Object.keys(groupRange.group_ranges).length > 0;
      const empty = !(hasSubRange || groupRange.group_addresses.length > 0);
      if (empty) {
        return nothing;
      }
      const selectable = this._selectableRanges(this.data.group_ranges).has(key);
      const selected = selectable && this.selectedRanges.includes(key);
      const rangeClasses = {
        "range-item": true,
        "root-range": level === 0,
        "sub-range": level > 0,
        selectable: selectable,
        "selected-range": selected,
        "non-selected-range": selectable && !selected,
      };
      const rangeContent = html`<div
        class=${classMap(rangeClasses)}
        toggle-range=${selectable ? key : nothing}
        @click=${
          selectable
            ? this.multiselect
              ? this._selectionChangedMulti
              : this._selectionChangedSingle
            : nothing
        }
      >
        <span class="range-key">${key}</span>
        <span class="range-text">${groupRange.name}</span>
      </div>`;

      if (hasSubRange) {
        const groupClasses = {
          "root-group": level === 0,
          "sub-group": level !== 0,
        };
        return html`<div class=${classMap(groupClasses)}>
          ${rangeContent} ${this._recurseData(groupRange.group_ranges, level + 1)}
        </div>`;
      }

      return html`${rangeContent}`;
    });
    return html`${childTemplates}`;
  }

  private _selectionChangedMulti(ev) {
    const rangeKey = (ev.target as Element).getAttribute("toggle-range")!;
    this._setSelection(
      this.selectedRanges.includes(rangeKey)
        ? this.selectedRanges.filter((key) => key !== rangeKey)
        : [...this.selectedRanges, rangeKey],
    );
  }

  private _selectionChangedSingle(ev) {
    const rangeKey = (ev.target as Element).getAttribute("toggle-range")!;
    this._setSelection(this.selectedRanges.includes(rangeKey) ? [] : [rangeKey]);
  }

  private _setSelection(selectedRanges: string[]) {
    logger.debug("selection changed", selectedRanges);
    this.selectedRanges = selectedRanges;
    fireEvent(this, "knx-group-range-selection-changed", { selectedRanges });
  }

  static styles = css`
    :host {
      margin: 0;
      height: 100%;
      overflow-y: scroll;
      overflow-x: hidden;
      background-color: var(--card-background-color);
    }

    .ha-tree-view {
      cursor: default;
    }

    .root-group {
      margin-bottom: 8px;
    }

    .root-group > * {
      padding-top: 5px;
      padding-bottom: 5px;
    }

    .range-item {
      display: block;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
      font-size: 0.875rem;
    }

    .range-item > * {
      vertical-align: middle;
      pointer-events: none;
    }

    .range-key {
      color: var(--text-primary-color);
      font-size: 0.75rem;
      font-weight: 700;
      background-color: var(--label-badge-grey);
      border-radius: 4px;
      padding: 1px 4px;
      margin-right: 2px;
    }

    .root-range {
      padding-left: 8px;
      font-weight: 500;
      background-color: var(--secondary-background-color);

      & .range-key {
        color: var(--primary-text-color);
        background-color: var(--card-background-color);
      }
    }

    .sub-range {
      padding-left: 13px;
    }

    .selectable {
      cursor: pointer;
    }

    .selectable:hover {
      background-color: rgba(var(--rgb-primary-text-color), 0.04);
    }

    .selected-range {
      background-color: rgba(var(--rgb-primary-color), 0.12);

      & .range-key {
        background-color: var(--primary-color);
      }
    }

    .selected-range:hover {
      background-color: rgba(var(--rgb-primary-color), 0.07);
    }

    .non-selected-range {
      background-color: var(--card-background-color);
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-project-tree-view": KNXProjectTreeView;
  }
}
