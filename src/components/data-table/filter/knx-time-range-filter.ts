/**
 * KNX Time-Range Filter Component
 *
 * A filter panel that lets the user restrict the Group Monitor to a time range.
 * It wraps Home Assistant's `date-range-picker` (calendar + time + preset
 * sidebar). Selecting a range emits `time-range-changed`; the controller then
 * transparently loads any history that isn't already in the buffer.
 *
 * Sidebar presets are "last X" ranges and are reported as open-ended (no end),
 * so the live stream keeps running. A manual calendar selection reports a
 * bounded `[start, end]` range, which the controller treats as absolute history.
 */

import type { TemplateResult } from "lit";
import { css, html, LitElement, nothing } from "lit";
import { customElement, property, query, state } from "lit/decorators";
import { mdiFilterVariantRemove } from "@mdi/js";

import "@ha/components/ha-icon-button";
import "@ha/components/ha-alert";
import "@ha/components/ha-spinner";
import "@ha/components/date-picker/ha-date-range-picker";
import type {
  DateRangePickerRanges,
  HaDateRangePicker,
} from "@ha/components/date-picker/ha-date-range-picker";
import { formatShortDateTime } from "@ha/common/datetime/format_date_time";
import { consume } from "@ha/common/decorators/consume";
import { fireEvent } from "@ha/common/dom/fire_event";
import type { LocalizeKeys } from "@ha/common/translations/localize";
import { configContext, internationalizationContext } from "@ha/data/context";
import type { FrontendLocaleData } from "@ha/data/translation";
import type { HomeAssistantConfig } from "@ha/types";

import "../../flex-content-expansion-panel";
import { consumeKnxLocalize } from "../../../localize/consume-knx-localize";
import type { KnxLocalizeFunc } from "../../../localize/localize";

/** Localize key -> range length in seconds for the preset sidebar. */
const PRESET_RANGES: { labelKey: LocalizeKeys; seconds: number }[] = [
  {
    labelKey: "component.knx.config_panel.group_monitor.time_range.options.5_minutes",
    seconds: 5 * 60,
  },
  {
    labelKey: "component.knx.config_panel.group_monitor.time_range.options.30_minutes",
    seconds: 30 * 60,
  },
  { labelKey: "ui.components.date-range-picker.ranges.now-1h", seconds: 3600 },
  {
    labelKey: "component.knx.config_panel.group_monitor.time_range.options.6_hours",
    seconds: 6 * 3600,
  },
  { labelKey: "ui.components.date-range-picker.ranges.now-24h", seconds: 86400 },
  { labelKey: "ui.components.date-range-picker.ranges.now-7d", seconds: 7 * 86400 },
];

/** Event payload for a selected time range (epoch milliseconds). */
export interface TimeRangeChangedEvent {
  startMs: number;
  /** Undefined for an open-ended ("until now") range. */
  endMs?: number;
}

@customElement("knx-time-range-filter")
export class KnxTimeRangeFilter extends LitElement {
  @state()
  @consumeKnxLocalize()
  private localize!: KnxLocalizeFunc;

  @state()
  @consume({
    context: internationalizationContext,
    subscribe: true,
    transform: ({ locale }) => locale,
  })
  private _locale!: FrontendLocaleData;

  @state()
  @consume({ context: configContext, subscribe: true, transform: ({ config }) => config })
  private _hassConfig!: HomeAssistantConfig["config"];

  @property({ type: Boolean, reflect: true }) public expanded = false;

  /** Active range start in epoch milliseconds, or undefined when none. */
  @property({ attribute: false }) public startMs?: number;

  /** Active range end in epoch milliseconds, or undefined for open-ended/live. */
  @property({ attribute: false }) public endMs?: number;

  /** Whether a history load is in progress. */
  @property({ type: Boolean }) public loading = false;

  /** Localized warning text to display, if any. */
  @property({ attribute: false }) public warning?: string;

  @query("ha-date-range-picker") private _datePicker?: HaDateRangePicker;

  /** Set when a sidebar preset was clicked, read on the following value-changed. */
  private _presetSelected = false;

  private _openPicker(ev: MouseEvent): void {
    ev.stopPropagation();
    this._datePicker?.open();
  }

  private _expandedChanged(ev: CustomEvent<{ expanded: boolean }>): void {
    this.expanded = ev.detail.expanded;
    fireEvent(this, "expanded-changed", { expanded: this.expanded });
  }

  private _onPresetSelected(): void {
    this._presetSelected = true;
  }

  private _onValueChanged(ev: CustomEvent<{ value: { startDate: Date; endDate: Date } }>): void {
    const { startDate, endDate } = ev.detail.value;
    // `value-changed` is dispatched before `preset-selected`, so defer reading
    // the flag until both synchronous events have fired.
    queueMicrotask(() => {
      const preset = this._presetSelected;
      this._presetSelected = false;
      fireEvent(this, "time-range-changed", {
        startMs: startDate.getTime(),
        endMs: preset ? undefined : endDate.getTime(),
      });
    });
  }

  private _clear(ev: MouseEvent): void {
    ev.stopPropagation();
    ev.preventDefault();
    fireEvent(this, "time-range-cleared", undefined);
  }

  private get _ranges(): DateRangePickerRanges {
    const now = new Date();
    const ranges: DateRangePickerRanges = {};
    for (const { labelKey, seconds } of PRESET_RANGES) {
      ranges[this.localize(labelKey)] = [new Date(now.getTime() - seconds * 1000), now];
    }
    return ranges;
  }

  private get _summary(): string {
    if (this.startMs === undefined) {
      return this.localize("component.knx.config_panel.group_monitor.time_range.select");
    }
    const start = formatShortDateTime(new Date(this.startMs), this._locale, this._hassConfig);
    const end =
      this.endMs === undefined
        ? this.localize("component.knx.config_panel.group_monitor.time_range.now")
        : formatShortDateTime(new Date(this.endMs), this._locale, this._hassConfig);
    return `${start} – ${end}`;
  }

  protected render(): TemplateResult {
    const hasValue = this.startMs !== undefined;
    // Default the picker to the last hour when no range is active.
    const now = new Date();
    const startDate =
      this.startMs !== undefined ? new Date(this.startMs) : new Date(now.getTime() - 3600_000);
    const endDate = this.endMs !== undefined ? new Date(this.endMs) : now;

    return html`
      <flex-content-expansion-panel
        leftChevron
        .expanded=${this.expanded}
        @expanded-changed=${this._expandedChanged}
      >
        <div slot="header" class="header">
          <span class="title">
            ${this.localize("component.knx.config_panel.group_monitor.time_range.title")}
            ${hasValue ? html`<div class="badge">1</div>` : nothing}
          </span>
          <div class="controls">
            ${
              hasValue
                ? html`
                    <ha-icon-button
                      .path=${mdiFilterVariantRemove}
                      @click=${this._clear}
                      .title=${this.localize("ui.components.subpage-data-table.clear_filter")}
                    ></ha-icon-button>
                  `
                : nothing
            }
          </div>
        </div>

        ${
          this.expanded
            ? html`
                <div class="filter-content">
                  <p class="description">
                    ${this.localize("component.knx.config_panel.group_monitor.time_range.description")}
                  </p>
                  ${
                    this.warning
                      ? html`<ha-alert alert-type="warning">${this.warning}</ha-alert>`
                      : nothing
                  }
                  <div class="picker-row" @click=${this._openPicker}>
                    ${
                      this.loading
                        ? html`<ha-spinner size="small"></ha-spinner>`
                        : html`
                            <ha-date-range-picker
                              minimal
                              .ranges=${this._ranges}
                              .startDate=${startDate}
                              .endDate=${endDate}
                              .popoverPlacement=${"right"}
                              time-picker
                              @preset-selected=${this._onPresetSelected}
                              @value-changed=${this._onValueChanged}
                            ></ha-date-range-picker>
                            <span class="picker-label">
                              ${
                                hasValue
                                  ? this._summary
                                  : this.localize(
                                      "component.knx.config_panel.group_monitor.time_range.select",
                                    )
                              }
                            </span>
                          `
                    }
                  </div>
                </div>
              `
            : nothing
        }
      </flex-content-expansion-panel>
    `;
  }

  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
      border-bottom: 1px solid var(--divider-color);
    }

    flex-content-expansion-panel {
      --ha-card-border-radius: 0;
      --expansion-panel-content-padding: 0;
      flex: 1;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      width: 100%;
    }

    .title {
      display: flex;
      align-items: center;
      font-weight: 500;
    }

    .badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      margin-left: 8px;
      min-width: 20px;
      height: 20px;
      box-sizing: border-box;
      border-radius: 50%;
      font-weight: 500;
      background-color: var(--primary-color);
      color: var(--text-primary-color, white);
      font-size: 12px;
      padding: 0 4px;
    }

    .controls {
      display: flex;
      align-items: center;
    }

    .filter-content {
      display: flex;
      flex-direction: column;
      padding: 0 16px 16px;
    }

    .description {
      color: var(--secondary-text-color);
      font-size: 0.85em;
      margin: 4px 0 12px;
      line-height: 1.4;
    }

    .picker-row {
      display: flex;
      align-items: center;
      cursor: pointer;
      border-radius: 4px;
      margin: 0 -8px;
      padding: 0 8px;
    }

    .picker-row:hover {
      background: var(--secondary-background-color);
    }

    .picker-label {
      font-size: 0.9em;
      line-height: 1.4;
      overflow-wrap: anywhere;
      color: var(--primary-text-color);
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-time-range-filter": KnxTimeRangeFilter;
  }

  // for fire event
  interface HASSDomEvents {
    "time-range-changed": TimeRangeChangedEvent;
    "time-range-cleared": undefined;
  }
}
