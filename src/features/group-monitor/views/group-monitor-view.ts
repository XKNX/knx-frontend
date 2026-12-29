import { css, html, LitElement, nothing } from "lit";
import type { CSSResultGroup, TemplateResult } from "lit";

import memoize from "memoize-one";

import "@ha/layouts/hass-loading-screen";
import "@ha/layouts/hass-tabs-subpage-data-table";
import "@ha/components/ha-alert";
import "@ha/components/ha-button";
import "@ha/components/ha-icon-button";
import type { HASSDomEvent } from "@ha/common/dom/fire_event";
import type {
  DataTableColumnContainer,
  RowClickedEvent,
  SortingChangedEvent,
} from "@ha/components/data-table/ha-data-table";
import { consume } from "@ha/common/decorators/consume";
import { apiContext, connectionContext, internationalizationContext } from "@ha/data/context";
import type { FrontendLocaleData } from "@ha/data/translation";
import type { HomeAssistant, HomeAssistantApi, HomeAssistantConnection, Route } from "@ha/types";
import type { PageNavigation } from "@ha/layouts/hass-tabs-subpage";
import { isMobileClient } from "@ha/util/is_mobile";
import { isTouch } from "@ha/util/is_touch";

import "../../../components/data-table/cell/knx-table-cell";
import "../../../components/data-table/cell/knx-table-cell-filterable";
import "../../../components/data-table/filter/knx-list-filter";
import "../../../components/data-table/filter/knx-time-delta-filter";
import "../../../components/data-table/filter/knx-time-range-filter";

import { customElement, property, state } from "lit/decorators";
import { storage } from "@ha/common/decorators/storage";
import { navigate } from "@ha/common/navigate";
import { formatNumber } from "@ha/common/number/format_number";
import type { LocalizeFunc } from "@ha/common/translations/localize";
import {
  mdiClose,
  mdiDatabaseRemove,
  mdiDeleteSweep,
  mdiFastForward,
  mdiPause,
  mdiPlus,
  mdiRefresh,
  mdiRobot,
} from "@mdi/js";
import "../../../components/knx-icon-overflow-menu";
import "../../../components/knx-row-overflow-menu";
import type { IconOverflowMenuItem } from "../../../components/knx-icon-overflow-menu";

import { showTelegramInfoDialog } from "../dialogs/show-telegram-info-dialog";
import type { TelegramInfoDialogParams } from "../dialogs/telegram-info-dialog";
import { formatTimeWithMilliseconds, formatTimeDelta, formatDate } from "../../../utils/format";
import type { TelegramRow, TelegramRowKeys } from "../types/telegram-row";
import { openAutomationEditor } from "../../../utils/automation";
import { buildAutomationFromTelegram } from "../utils/automation";
import type { ToggleFilterEvent } from "../../../components/data-table/cell/knx-table-cell-filterable";
import { GroupMonitorController } from "../controller/group-monitor-controller";
import type { HistoryCutOff, HistoryWarning } from "../controller/group-monitor-controller";
import {
  UNKNOWN_DPT_ID,
  type DistinctValueInfo,
  type DistinctValues,
} from "../services/facet-index";
import { groupMonitorTab } from "../../../knx-router";

import type { KNX } from "../../../types/knx";
import type {
  SelectionChangedEvent as ListFilterSelectionChangedEvent,
  ExpandedChangedEvent as ListFilterExpandedChangedEvent,
  Config as ListFilterConfig,
} from "../../../components/data-table/filter/knx-list-filter";
import type { TimeDeltaChangedEvent } from "../../../components/data-table/filter/knx-time-delta-filter";
import type { TimeRangeChangedEvent } from "../../../components/data-table/filter/knx-time-range-filter";
import { showKnxProjectUploadDialog } from "../../../dialogs/show-knx-project-upload-dialog";
import { dptInClasses, stringToDpt } from "../../../utils/dpt";

/** Persisted column layout (order + hidden columns) for one breakpoint. */
interface StoredColumnLayout {
  columnOrder?: string[];
  hiddenColumns?: string[];
}

/** Persisted column settings, keyed by layout breakpoint. */
interface StoredColumns {
  wide?: StoredColumnLayout;
  narrow?: StoredColumnLayout;
}

/**
 * Migrates persisted column settings to include columns added after the
 * setting was first stored. The "offset" (Delta) column was split out of the
 * "timestampIso" (Time/Date) column, so existing column orders predate it and
 * would otherwise append it at the end. Insert it right after "timestampIso".
 *
 * @returns The migrated settings, or the original reference if nothing changed.
 */
export function migrateStoredColumns(stored: StoredColumns | undefined): StoredColumns | undefined {
  if (!stored) return stored;

  let changed = false;
  const migrateLayout = (layout?: StoredColumnLayout): StoredColumnLayout | undefined => {
    const order = layout?.columnOrder;
    if (!order || order.includes("offset") || !order.includes("timestampIso")) {
      return layout;
    }
    const nextOrder = [...order];
    nextOrder.splice(nextOrder.indexOf("timestampIso") + 1, 0, "offset");
    changed = true;
    return { ...layout, columnOrder: nextOrder };
  };

  const migrated: StoredColumns = {
    ...stored,
    wide: migrateLayout(stored.wide),
    narrow: migrateLayout(stored.narrow),
  };

  return changed ? migrated : stored;
}

/**
 * KNX Group Monitor Component
 *
 * A real-time monitoring interface for KNX telegrams that provides:
 * - Live telegram streaming with pause/resume functionality
 * - Advanced filtering by source, destination, direction, and telegram type
 * - Sortable data table with detailed telegram information
 * - Navigation between telegrams with detailed view dialog
 * - Historical telegram loading and management
 * - Ring buffer storage with dynamic limit based on recent telegrams plus buffer
 * - Smart refresh that merges new telegrams with existing cache (no data loss)
 * - URL-based filtering for deep linking and to persist filter combinations
 *
 * ## URL Filter Parameters
 *
 * The component supports URL-based filtering:
 *
 * - `?source=1.2.3,4.5.6` - Filter by source addresses (comma-separated)
 * - `?destination=1/2/3,4/5/6` - Filter by destination addresses (comma-separated)
 * - `?direction=Incoming` - Filter by telegram direction (comma-separated)
 * - `?telegramtype=GroupValueWrite,GroupValueRead` - Filter by telegram types (comma-separated)
 * - `?dpt=1.001,5.001` - Filter by Data Point Types (comma-separated); `unknown` matches telegrams without DPT
 * - `?timedelta_before=100` - Include telegrams up to 100ms before a match (only applies when list filters are active)
 * - `?timedelta_after=100` - Include telegrams up to 100ms after a match (only applies when list filters are active)
 *
 * **Examples:**
 * ```
 * /knx/group_monitor?source=1.1.1&destination=2/3/4
 * /knx/group_monitor?direction=Incoming&telegramtype=GroupValueWrite
 * /knx/group_monitor?source=1.2.3,1.2.4&destination=5/6/7
 * ```
 */
@customElement("knx-group-monitor")
export class KNXGroupMonitor extends LitElement {
  // Static definitions
  static get styles(): CSSResultGroup {
    return [
      css`
        :host {
          --table-row-alternative-background-color: var(--primary-background-color);
        }

        .table-header {
          border-bottom: 1px solid var(--divider-color);
          padding-bottom: 12px;
        }

        :host {
          --ha-data-table-row-style: {
            font-size: 0.9em;
            padding: 8px 0;
          };
        }

        .filter-wrapper {
          display: flex;
          flex-direction: column;
        }

        .alert-actions {
          display: flex;
          align-items: center;
        }

        .alert-actions ha-button {
          width: max-content;
          white-space: nowrap;
        }
      `,
    ];
  }

  /** Home Assistant instance for API communication */
  @property({ type: Object }) public hass!: HomeAssistant;

  @consume({ context: apiContext, subscribe: true })
  private _api!: HomeAssistantApi;

  @consume({ context: connectionContext, subscribe: true })
  private _connection!: HomeAssistantConnection;

  /** KNX integration instance providing localization and configuration */
  @property({ attribute: false }) public knx!: KNX;

  /** Whether the UI is in narrow/mobile layout mode */
  @property({ type: Boolean, reflect: true }) public narrow!: boolean;

  /** Current route information */
  @property({ type: Object }) public route?: Route;

  /** Navigation tabs configuration */
  @property({ type: Array, reflect: false }) public tabs!: PageNavigation[];

  @storage({
    key: "knx-group-monitor-columns",
    state: false,
    subscribe: false,
  })
  private _storedColumns?: StoredColumns;

  /**
   * Key for memoized localized content. Unlike the language, it also changes when the
   * translations of a new language have been loaded.
   */
  @state()
  @consume({
    context: internationalizationContext,
    subscribe: true,
    transform: ({ localize }) => localize,
  })
  private _haLocalize!: LocalizeFunc;

  @state()
  @consume({
    context: internationalizationContext,
    subscribe: true,
    transform: ({ locale }) => locale,
  })
  private _locale!: FrontendLocaleData;

  @state() private _projectAlertDismissed = false;

  /** GroupMonitor controller instance */
  private controller = new GroupMonitorController(this);

  /**
   * Detects if the current device is a mobile touch device
   * Used to disable quick filter buttons on mobile for better UX
   */
  private get isMobileTouchDevice(): boolean {
    return isMobileClient && isTouch;
  }

  /**
   * Gets both filtered telegrams and cross-filtered facet values in one call.
   * Keeping them synchronized prevents the table and filter badges from
   * rendering against different filter states.
   */
  private _getFilteredData() {
    return this.controller.getFilteredTelegramsAndDistinctValues();
  }

  /**
   * Combines known DPT metadata with telegram-derived cross-filter counts.
   *
   * Metadata-only DPTs and the unknown bucket remain selectable even when no
   * telegram currently matches them.
   */
  private _getDptFilterData(distinctValues: DistinctValues): DistinctValueInfo[] {
    const dptMap: Record<string, DistinctValueInfo> = {};

    // 1. Initialize with all known DPTs from metadata
    if (this.knx.dptMetadata) {
      for (const [dptId, meta] of Object.entries(this.knx.dptMetadata)) {
        dptMap[dptId] = {
          id: dptId,
          name: meta.name || "",
          crossFilteredCount: 0,
        };
      }
    }

    // 2. Always offer the "unknown" bucket for telegrams without DPT information
    dptMap[UNKNOWN_DPT_ID] = {
      id: UNKNOWN_DPT_ID,
      name: "",
      crossFilteredCount: 0,
    };

    // 3. Override/update with actual telegram distinct values
    for (const info of Object.values(distinctValues.dpt)) {
      const dptId = info.id;
      dptMap[dptId] = {
        ...dptMap[dptId],
        ...info,
        name: dptMap[dptId]?.name || info.name,
      };
    }

    return Object.values(dptMap);
  }

  // ============================================================================
  // Lifecycle Methods
  // ============================================================================

  /**
   * Component initialization - loads recent telegrams and establishes WebSocket connection
   * Called once when the component is first rendered
   */
  public async firstUpdated(): Promise<void> {
    const migrated = migrateStoredColumns(this._storedColumns);
    if (migrated !== this._storedColumns) {
      this._storedColumns = migrated;
    }
    await this.controller.setup(
      this._api,
      this._connection,
      this.knx.connectionInfo.telegram_retention,
    );
  }

  /**
   * Localized search label showing telegram count
   * Adapts based on narrow layout and singular/plural forms
   */
  private get searchLabel(): string {
    if (this.narrow) {
      return this.knx.localize("ui.common.search");
    }
    const { filteredTelegrams } = this._getFilteredData();
    const count = filteredTelegrams.length;
    const key =
      count === 1
        ? "component.knx.config_panel.group_monitor.search_label_singular"
        : "component.knx.config_panel.group_monitor.search_label";
    return this.knx.localize(key, { count });
  }

  // ============================================================================
  // Filter Configurations
  // ============================================================================

  /**
   * Memoized configuration for source address filter
   */
  private _sourceFilterConfig = memoize(
    (_localize: unknown): ListFilterConfig<DistinctValueInfo> => ({
      idField: {
        filterable: false,
        sortable: false,
        mapper: (item: DistinctValueInfo) => item.id,
      },
      primaryField: {
        fieldName: this.knx.localize(
          "component.knx.config_panel.group_monitor.filters.source.sort.options.address",
        ),
        filterable: true,
        sortable: true,
        sortAscendingText: this.knx.localize("component.knx.config_panel.common.sort.ascending"),
        sortDescendingText: this.knx.localize("component.knx.config_panel.common.sort.descending"),
        sortDefaultDirection: "asc",
        mapper: (item: DistinctValueInfo) => item.id,
      },
      secondaryField: {
        fieldName: this.knx.localize(
          "component.knx.config_panel.group_monitor.filters.source.sort.options.name",
        ),
        filterable: true,
        sortable: true,
        sortAscendingText: this.knx.localize("component.knx.config_panel.common.sort.ascending"),
        sortDescendingText: this.knx.localize("component.knx.config_panel.common.sort.descending"),
        sortDefaultDirection: "asc",
        mapper: (item: DistinctValueInfo) => item.name,
      },
      badgeField: {
        fieldName: this.knx.localize("component.knx.config_panel.common.sort.options.count"),
        filterable: false,
        sortable: true,
        sortDefaultDirection: "desc",
        mapper: (item: DistinctValueInfo) => `${item.crossFilteredCount}`,
      },
    }),
  );

  /**
   * Memoized configuration for destination address filter
   */
  private _destinationFilterConfig = memoize(
    (_localize: unknown): ListFilterConfig<DistinctValueInfo> => ({
      idField: {
        filterable: false,
        sortable: false,
        mapper: (item: DistinctValueInfo) => item.id,
      },
      primaryField: {
        fieldName: this.knx.localize(
          "component.knx.config_panel.group_monitor.filters.destination.sort.options.address",
        ),
        filterable: true,
        sortable: true,
        sortAscendingText: this.knx.localize("component.knx.config_panel.common.sort.ascending"),
        sortDescendingText: this.knx.localize("component.knx.config_panel.common.sort.descending"),
        sortDefaultDirection: "asc",
        mapper: (item: DistinctValueInfo) => item.id,
      },
      secondaryField: {
        fieldName: this.knx.localize(
          "component.knx.config_panel.group_monitor.filters.destination.sort.options.name",
        ),
        filterable: true,
        sortable: true,
        sortAscendingText: this.knx.localize("component.knx.config_panel.common.sort.ascending"),
        sortDescendingText: this.knx.localize("component.knx.config_panel.common.sort.descending"),
        sortDefaultDirection: "asc",
        mapper: (item: DistinctValueInfo) => item.name,
      },
      badgeField: {
        fieldName: this.knx.localize("component.knx.config_panel.common.sort.options.count"),
        filterable: false,
        sortable: true,
        sortDefaultDirection: "desc",
        mapper: (item: DistinctValueInfo) => `${item.crossFilteredCount}`,
      },
    }),
  );

  /**
   * Memoized configuration for direction filter (Incoming/Outgoing)
   */
  private _directionFilterConfig = memoize(
    (_localize: unknown): ListFilterConfig<DistinctValueInfo> => ({
      idField: {
        filterable: false,
        sortable: false,
        mapper: (item: DistinctValueInfo) => item.id,
      },
      primaryField: {
        filterable: false,
        sortable: false,
        mapper: (item: DistinctValueInfo) => item.id,
      },
      secondaryField: {
        filterable: false,
        sortable: false,
        mapper: (item: DistinctValueInfo) => item.name,
      },
      badgeField: {
        filterable: false,
        sortable: false,
        mapper: (item: DistinctValueInfo) => `${item.crossFilteredCount}`,
      },
    }),
  );

  /**
   * Memoized configuration for telegram type filter
   */
  private _telegramTypeFilterConfig = memoize(
    (_localize: unknown): ListFilterConfig<DistinctValueInfo> => ({
      idField: {
        filterable: false,
        sortable: false,
        mapper: (item: DistinctValueInfo) => item.id,
      },
      primaryField: {
        filterable: false,
        sortable: false,
        mapper: (item: DistinctValueInfo) => item.id,
      },
      secondaryField: {
        filterable: false,
        sortable: false,
        mapper: (item: DistinctValueInfo) => item.name,
      },
      badgeField: {
        filterable: false,
        sortable: false,
        mapper: (item: DistinctValueInfo) => `${item.crossFilteredCount}`,
      },
    }),
  );

  /**
   * Memoized configuration for DPT filter
   */
  private _dptFilterConfig = memoize((_localize: unknown): ListFilterConfig<DistinctValueInfo> => ({
    idField: {
      filterable: false,
      sortable: false,
      mapper: (item: DistinctValueInfo) => item.id,
    },
    primaryField: {
      fieldName: this.knx.localize(
        "component.knx.config_panel.common.filter.dpt.sort.options.number",
      ),
      filterable: true,
      sortable: true,
      sortAscendingText: this.knx.localize("component.knx.config_panel.common.sort.ascending"),
      sortDescendingText: this.knx.localize("component.knx.config_panel.common.sort.descending"),
      sortDefaultDirection: "asc",
      mapper: (item: DistinctValueInfo) =>
        item.id === UNKNOWN_DPT_ID ? this.knx.localize("state.default.unknown") : item.id,
    },
    secondaryField: {
      fieldName: this.knx.localize("ui.common.name"),
      filterable: true,
      sortable: true,
      sortAscendingText: this.knx.localize("component.knx.config_panel.common.sort.ascending"),
      sortDescendingText: this.knx.localize("component.knx.config_panel.common.sort.descending"),
      sortDefaultDirection: "asc",
      mapper: (item: DistinctValueInfo) => item.name,
    },
    badgeField: {
      fieldName: this.knx.localize("component.knx.config_panel.common.sort.options.count"),
      filterable: false,
      sortable: true,
      sortDefaultDirection: "desc",
      mapper: (item: DistinctValueInfo) => `${item.crossFilteredCount}`,
    },
  }));

  // ============================================================================
  // Event Handlers
  // ============================================================================

  /**
   * Handles data table sorting changes
   * Updates the active sort column and direction for relative time calculation
   */
  private _handleSortingChanged({
    detail: { column, direction },
  }: HASSDomEvent<SortingChangedEvent>) {
    this.controller.sortColumn = direction ? (column as TelegramRowKeys) : undefined;
    this.controller.sortDirection = direction || undefined;
  }

  private _handleColumnsChanged(
    ev: HASSDomEvent<{ columnOrder?: string[]; hiddenColumns?: string[] }>,
  ) {
    const { columnOrder, hiddenColumns } = ev.detail;
    const prev = this._storedColumns ?? {};
    this._storedColumns = {
      ...prev,
      [this.narrow ? "narrow" : "wide"]: { columnOrder, hiddenColumns },
    };
  }

  /**
   * Handles telegram row selection in the data table
   * Opens the detailed telegram information dialog
   */
  private _handleRowClick(ev: HASSDomEvent<RowClickedEvent>): void {
    const { filteredTelegrams } = this._getFilteredData();
    const telegramRow = filteredTelegrams.find((row) => row.id === ev.detail.id);

    if (!telegramRow) {
      return;
    }

    const params: TelegramInfoDialogParams = {
      knx: this.knx,
      telegram: telegramRow,
      narrow: this.narrow,
      filteredTelegrams,
    };

    showTelegramInfoDialog(this, params);
  }

  /** Toggles the pause state of telegram monitoring */
  private async _handlePauseToggle(): Promise<void> {
    // While an absolute time range is active the view is paused to freeze the
    // historical view. In that state the pause button releases the time-range
    // filter (keeping the loaded data) and resumes the live stream instead.
    if (this.controller.hasAbsoluteTimeRange) {
      this.controller.clearTimeRangeFilter();
      return;
    }
    await this.controller.togglePause();
  }

  /** Reloads recent telegrams from the server */
  private async _handleReload(): Promise<void> {
    await this.controller.reload(this._api);
  }

  /** Attempts to reconnect after a connection error */
  private async _retryConnection(): Promise<void> {
    await this.controller.retryConnection(this._api, this._connection);
  }

  private _openProjectUploadDialog(): void {
    showKnxProjectUploadDialog(this, { hass: this.hass, knx: this.knx });
  }

  private _dismissProjectAlert(): void {
    this._projectAlertDismissed = true;
  }

  /** Clears the persistent cache (IndexedDB + coverage), then reloads */
  private async _handleClearCache(): Promise<void> {
    await this.controller.clearCache();
    await this.controller.reload(this._api);
  }

  /** Clears all active filters */
  private _handleClearFilters(): void {
    this.controller.clearFilters(this.route);
  }

  /**
   * Clears all telegrams from the display and resets filter data
   * Enables the reload button to fetch fresh data
   */
  private _handleClearRows(): void {
    this.controller.clearTelegrams();
  }

  /** Applies a selected time range, transparently loading any missing history */
  private _handleTimeRangeChanged = (ev: HASSDomEvent<TimeRangeChangedEvent>): void => {
    this.controller.applyTimeRangeFilter(
      this._api,
      ev.detail.startMs,
      ev.detail.endMs,
      this.knx.connectionInfo.telegram_retention,
    );
  };

  /** Releases the time-range filter (keeps loaded data) */
  private _handleTimeRangeCleared = (): void => {
    this.controller.clearTimeRangeFilter();
  };

  /** Maps a history warning code to localized text for display */
  private _historyWarningText(warning: HistoryWarning | null): string | undefined {
    switch (warning) {
      case "retention_clamped":
        return this.knx.localize(
          "component.knx.config_panel.group_monitor.time_range.retention_clamped",
        );
      case "partial_load":
        return this.knx.localize("component.knx.config_panel.group_monitor.time_range.partial");
      case "store_initializing":
        return this.knx.localize(
          "component.knx.config_panel.group_monitor.time_range.store_initializing",
        );
      default:
        return undefined;
    }
  }

  /** Text of the cut-off notice; shorter when narrow to save room */
  private _historyCutOffText(cutOff: HistoryCutOff): string {
    const key = this.narrow
      ? "group_monitor_cut_off_short"
      : cutOff.scope === "recent"
        ? "group_monitor_cut_off_recent"
        : "group_monitor_cut_off_range";
    return this.knx.localize(key, {
      loaded: formatNumber(cutOff.loaded, this._locale),
      total: formatNumber(cutOff.total, this._locale),
    });
  }

  private _loadOlderTelegrams(): void {
    this.controller.loadOlderTelegrams(this._api, this.knx.connectionInfo.telegram_retention);
  }

  private _dismissHistoryCutOff(): void {
    this.controller.dismissHistoryCutOff();
  }

  /** Handles expansion of the time-range filter panel */
  private _handleTimeRangeExpanded = (ev: CustomEvent<{ expanded: boolean }>): void => {
    this.controller.updateExpandedFilter("timerange", ev.detail.expanded);
  };

  // ============================================================================
  // Filter Event Handlers
  // ============================================================================

  /** Generic handler for filter selection changes */
  private _onFilterSelectionChange = (filterType: string, value: string[]): void => {
    this.controller.setFilterFieldValue(filterType, value, this.route);
  };

  /** Generic handler for filter panel expansion state changes */
  private _onFilterExpansionChange = (id: string, expanded: boolean): void => {
    this.controller.updateExpandedFilter(id, expanded);
  };

  // knx-list-filter component event handlers

  /** Handles source filter selection changes */
  private _handleSourceFilterChange = (ev: HASSDomEvent<ListFilterSelectionChangedEvent>): void => {
    this._onFilterSelectionChange("source", ev.detail.value);
  };

  /** Handles source filter panel expansion */
  private _handleSourceFilterExpanded = (
    ev: HASSDomEvent<ListFilterExpandedChangedEvent>,
  ): void => {
    this._onFilterExpansionChange("source", ev.detail.expanded);
  };

  /** Handles destination filter selection changes */
  private _handleDestinationFilterChange = (
    ev: HASSDomEvent<ListFilterSelectionChangedEvent>,
  ): void => {
    this._onFilterSelectionChange("destination", ev.detail.value);
  };

  /** Handles destination filter panel expansion */
  private _handleDestinationFilterExpanded = (
    ev: HASSDomEvent<ListFilterExpandedChangedEvent>,
  ): void => {
    this._onFilterExpansionChange("destination", ev.detail.expanded);
  };

  /** Handles direction filter selection changes */
  private _handleDirectionFilterChange = (
    ev: HASSDomEvent<ListFilterSelectionChangedEvent>,
  ): void => {
    this._onFilterSelectionChange("direction", ev.detail.value);
  };

  /** Handles direction filter panel expansion */
  private _handleDirectionFilterExpanded = (
    ev: HASSDomEvent<ListFilterExpandedChangedEvent>,
  ): void => {
    this._onFilterExpansionChange("direction", ev.detail.expanded);
  };

  /** Handles telegram type filter selection changes */
  private _handleTelegramTypeFilterChange = (
    ev: HASSDomEvent<ListFilterSelectionChangedEvent>,
  ): void => {
    this._onFilterSelectionChange("telegramtype", ev.detail.value);
  };

  /** Handles telegram type filter panel expansion */
  private _handleTelegramTypeFilterExpanded = (
    ev: HASSDomEvent<ListFilterExpandedChangedEvent>,
  ): void => {
    this._onFilterExpansionChange("telegramtype", ev.detail.expanded);
  };

  /** Handles time-delta filter value changes */
  private _handleTimeDeltaChanged = (ev: HASSDomEvent<TimeDeltaChangedEvent>): void => {
    this.controller.setTimeDelta(ev.detail.deltaBefore, ev.detail.deltaAfter, this.route);
  };

  /** Handles time-delta filter panel expansion */
  private _handleTimeDeltaExpanded = (ev: CustomEvent<{ expanded: boolean }>): void => {
    this._onFilterExpansionChange("timedelta", ev.detail.expanded);
  };

  private _handleDptFilterChange = (ev: HASSDomEvent<ListFilterSelectionChangedEvent>): void => {
    this._onFilterSelectionChange("dpt", ev.detail.value);
  };

  private _handleDptFilterExpanded = (ev: HASSDomEvent<ListFilterExpandedChangedEvent>): void => {
    this._onFilterExpansionChange("dpt", ev.detail.expanded);
  };

  // Table cell filter toggle handlers (for quick filtering from table cells)

  /** Toggles source address filter from table cell click */
  private _handleSourceFilterToggle = (ev: HASSDomEvent<ToggleFilterEvent>): void => {
    this.controller.toggleFilterValue("source", ev.detail.value, this.route);
  };

  /** Toggles destination address filter from table cell click */
  private _handleDestinationFilterToggle = (ev: HASSDomEvent<ToggleFilterEvent>): void => {
    this.controller.toggleFilterValue("destination", ev.detail.value, this.route);
  };

  /** Toggles telegram type filter from table cell click */
  private _handleTelegramTypeFilterToggle = (ev: HASSDomEvent<ToggleFilterEvent>): void => {
    this.controller.toggleFilterValue("telegramtype", ev.detail.value, this.route);
  };

  // ============================================================================
  // Data Table Column Definitions
  // ============================================================================

  /**
   * Memoized column configuration for the data table
   * Adapts column visibility and behavior based on layout and project status
   * @param narrow - Whether the UI is in narrow/mobile layout
   * @param projectLoaded - Whether a KNX project is loaded (affects column visibility)
   * @param _localize - Changes with the language and its translations (triggers re-memoization)
   */
  private _columns = memoize(
    (
      narrow: boolean,
      projectLoaded: boolean,
      _localize: unknown,
    ): DataTableColumnContainer<TelegramRow> => ({
      // Time/date column: time with milliseconds (primary) and date (secondary)
      ["timestampIso" as TelegramRowKeys]: {
        showNarrow: true,
        defaultHidden: narrow,
        filterable: true,
        sortable: true,
        direction: "desc",
        title: this.knx.localize("component.knx.config_panel.group_monitor.columns.time"),
        minWidth: "110px",
        maxWidth: "122px",
        template: (row) => html`
          <knx-table-cell>
            <div class="primary" slot="primary">${formatTimeWithMilliseconds(row.timestamp)}</div>
            <div class="secondary" slot="secondary">${formatDate(row.timestamp)}</div>
          </knx-table-cell>
        `,
      },

      // Time delta column: relative offset to the previous telegram when sorting by time
      ["offset" as TelegramRowKeys]: {
        showNarrow: true,
        defaultHidden: narrow,
        filterable: false,
        sortable: false,
        title: this.knx.localize("component.knx.config_panel.group_monitor.columns.time_delta"),
        minWidth: "90px",
        maxWidth: "100px",
        template: (row) => {
          if (
            row.offset === null ||
            (this.controller.sortColumn !== ("timestampIso" as TelegramRowKeys) &&
              this.controller.sortColumn !== undefined)
          ) {
            return nothing;
          }
          return html`
            <knx-table-cell>
              <div class="secondary" slot="secondary">
                <span>+${this._formatOffsetWithPrecision(row.offset)}</span>
              </div>
            </knx-table-cell>
          `;
        },
      },

      // Main source address column with filterable cell
      sourceAddress: {
        showNarrow: true,
        filterable: true,
        sortable: true,
        title: this.knx.localize("component.knx.config_panel.group_monitor.columns.source"),
        flex: 2,
        minWidth: "0",
        template: (row) => html`
          <knx-table-cell-filterable
            .knx=${this.knx}
            .filterValue=${row.sourceAddress}
            .filterDisplayText=${row.sourceAddress}
            .filterActive=${(this.controller.filters.source || []).includes(
              row.sourceAddress as string,
            )}
            .filterDisabled=${this.isMobileTouchDevice}
            @toggle-filter=${this._handleSourceFilterToggle}
          >
            <div class="primary" slot="primary">${row.sourceAddress}</div>
            ${
              row.sourceText
                ? html`
                    <div class="secondary" slot="secondary" title=${row.sourceText || ""}>
                      ${row.sourceText}
                    </div>
                  `
                : nothing
            }
          </knx-table-cell-filterable>
        `,
      },

      // Hidden column for source text/name filtering
      sourceText: {
        hidden: true,
        filterable: true,
        sortable: true,
        title: this.knx.localize("component.knx.config_panel.group_monitor.columns.source_name"),
      },

      // Hidden groupable source name column
      sourceName: {
        showNarrow: true,
        hidden: true,
        sortable: false,
        groupable: true,
        filterable: false,
        title: this.knx.localize("component.knx.config_panel.group_monitor.columns.source"),
      },

      // Main destination address column with filterable cell
      destinationAddress: {
        showNarrow: true,
        sortable: true,
        filterable: true,
        title: this.knx.localize("component.knx.config_panel.group_monitor.columns.destination"),
        flex: 2,
        minWidth: "0",
        template: (row) => html`
          <knx-table-cell-filterable
            .knx=${this.knx}
            .filterValue=${row.destinationAddress}
            .filterDisplayText=${row.destinationAddress}
            .filterActive=${(this.controller.filters.destination || []).includes(
              row.destinationAddress as string,
            )}
            .filterDisabled=${this.isMobileTouchDevice}
            @toggle-filter=${this._handleDestinationFilterToggle}
          >
            <div class="primary" slot="primary">${row.destinationAddress}</div>
            ${
              row.destinationText
                ? html`
                    <div class="secondary" slot="secondary" title=${row.destinationText || ""}>
                      ${row.destinationText}
                    </div>
                  `
                : nothing
            }
          </knx-table-cell-filterable>
        `,
      },

      // Hidden column for destination text/name filtering
      destinationText: {
        showNarrow: true,
        hidden: true,
        sortable: true,
        filterable: true,
        title: this.knx.localize(
          "component.knx.config_panel.group_monitor.columns.destination_name",
        ),
      },

      // Hidden groupable destination name column
      destinationName: {
        showNarrow: true,
        hidden: true,
        sortable: false,
        groupable: true,
        filterable: false,
        title: this.knx.localize("component.knx.config_panel.group_monitor.columns.destination"),
      },

      // Telegram type column with direction indicator and filterable cell
      type: {
        showNarrow: true,
        defaultHidden: narrow,
        title: this.knx.localize("component.knx.config_panel.group_monitor.columns.type"),
        filterable: true,
        sortable: true,
        groupable: true,
        minWidth: "155px",
        maxWidth: "155px",
        template: (row) => html`
          <knx-table-cell-filterable
            .knx=${this.knx}
            .filterValue=${row.type}
            .filterDisplayText=${row.type}
            .filterActive=${(this.controller.filters.telegramtype || []).includes(
              row.type as string,
            )}
            .filterDisabled=${this.isMobileTouchDevice}
            @toggle-filter=${this._handleTelegramTypeFilterToggle}
          >
            <div class="primary" slot="primary" title=${row.type}>${row.type}</div>
            <div
              class="secondary"
              slot="secondary"
              title=${row.direction + (row.dataSecure ? " DataSecure" : "")}
              style="color: ${
                row.direction === "Outgoing" ? "var(--knx-blue-text)" : "var(--knx-green-text)"
              }"
            >
              ${row.direction + (row.dataSecure ? " 🔒" : "")}
            </div>
          </knx-table-cell-filterable>
        `,
      },

      // Hidden direction column for separate filtering
      direction: {
        hidden: true,
        title: this.knx.localize("component.knx.config_panel.group_monitor.columns.direction"),
        filterable: true,
        groupable: true,
      },

      // Raw payload data column (hidden on narrow when project loaded)
      payload: {
        showNarrow: false,
        hidden: narrow && projectLoaded,
        title: this.knx.localize("component.knx.config_panel.group_monitor.columns.payload"),
        filterable: true,
        sortable: true,
        type: "numeric",
        minWidth: "105px",
        maxWidth: "105px",
        template: (row) => {
          if (!row.payload) return nothing;
          return html`
            <code
              style="
                display: inline-block;
                box-sizing: border-box;
                max-width: 100%;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
                font-size: 0.9em;
                background: var(--secondary-background-color);
                padding: 2px 4px;
                border-radius: 4px;
              "
              title=${row.payload}
            >
              ${row.payload}
            </code>
          `;
        },
      },

      // Decoded value column (only shown when project is loaded)
      value: {
        showNarrow: true,
        hidden: !projectLoaded,
        title: this.knx.localize("component.knx.config_panel.group_monitor.columns.value"),
        filterable: true,
        sortable: true,
        flex: 1,
        minWidth: "0",
        template: (row) => {
          const value = row.value;
          if (!value) return nothing;
          return html`
            <knx-table-cell>
              <span
                class="primary"
                slot="primary"
                style="font-weight: 500; color: var(--primary-color);"
                title=${value}
              >
                ${value}
              </span>
            </knx-table-cell>
          `;
        },
      },

      // Actions column
      actions: {
        lastFixed: true,
        showNarrow: true,
        title: "",
        label: this.knx.localize("ui.panel.config.generic.headers.actions"),
        type: "overflow-menu",
        template: (row) => this._telegramRowMenu(row),
      },
    }),
  );

  /**
   * Generates the row action menu for a telegram row
   */
  private _telegramRowMenu(row: TelegramRow): TemplateResult {
    return html`
      <knx-icon-overflow-menu
        narrow
        shared
        .items=${this._telegramRowMenuItems(row)}
      ></knx-icon-overflow-menu>
    `;
  }

  private _telegramRowMenuItems(row: TelegramRow): IconOverflowMenuItem[] {
    const items: IconOverflowMenuItem[] = [
      {
        path: mdiRobot,
        label: this.knx.localize("ui.panel.config.automation.picker.add_automation"),
        action: () => this._createAutomationFromTelegram(row),
      },
    ];

    const dpt = row.dptId ? stringToDpt(row.dptId) : null;
    if (!dpt) return items;

    if (dpt.main === 1) {
      items.push({
        path: mdiPlus,
        label: this.knx.localize("component.knx.config_panel.common.create_binary_sensor"),
        action: () =>
          navigate(
            `/knx/entities/create/binary_sensor?knx.ga_sensor.state=${row.destinationAddress}`,
          ),
      });
    } else if (dptInClasses(dpt, ["numeric", "string"], this.knx.dptMetadata)) {
      items.push({
        path: mdiPlus,
        label: this.knx.localize("component.knx.config_panel.common.create_sensor"),
        action: () =>
          navigate(
            `/knx/entities/create/sensor?knx.ga_sensor.state=${row.destinationAddress}&knx.ga_sensor.dpt=${row.dptId}`,
          ),
      });
    }

    return items;
  }

  /**
   * Opens the HA automation editor prefilled with a knx.telegram trigger
   * that matches the selected telegram row.
   */
  private _createAutomationFromTelegram(row: TelegramRow): void {
    const config = buildAutomationFromTelegram(row);
    openAutomationEditor(config, true);
  }

  // ============================================================================
  // Render Helper Methods
  // ============================================================================

  /**
   * Formats the telegram offset with appropriate precision.
   * If the offset in milliseconds is exactly 0 (00:00.000),
   * shows microsecond precision to display sub-millisecond timing.
   * @param offsetMicros - The offset in microseconds
   * @returns Formatted offset string
   */
  private _formatOffsetWithPrecision(offsetMicros: number | null): string {
    if (offsetMicros === null) {
      return formatTimeDelta(offsetMicros);
    }

    // Convert to milliseconds to check if it's exactly 0
    const offsetMs = Math.round(offsetMicros / 1000);

    // If millisecond part is 0 (e.g., 00:00.000), use microsecond precision
    if (offsetMs === 0 && offsetMicros !== 0) {
      return formatTimeDelta(offsetMicros, "microseconds");
    }

    // Otherwise use default millisecond precision
    return formatTimeDelta(offsetMicros, "milliseconds");
  }

  /**
   * Toolbar actions, rendered by knx-icon-overflow-menu as individual icon
   * buttons when wide and as menu entries when narrow.
   */
  private get _toolbarActions(): IconOverflowMenuItem[] {
    return [
      {
        path: this.controller.isPaused ? mdiFastForward : mdiPause,
        label: this.controller.isPaused
          ? this.knx.localize("component.knx.config_panel.group_monitor.resume")
          : this.knx.localize("component.knx.config_panel.group_monitor.pause"),
        action: () => this._handlePauseToggle(),
      },
      {
        path: mdiDeleteSweep,
        label: this.knx.localize("ui.common.clear"),
        disabled: this.controller.telegrams.length === 0,
        action: () => this._handleClearRows(),
      },
      {
        path: mdiRefresh,
        label: this.knx.localize("component.knx.config_panel.group_monitor.reload"),
        disabled: !this.controller.isReloadEnabled,
        action: () => this._handleReload(),
      },
      {
        path: mdiDatabaseRemove,
        label: this.knx.localize("component.knx.config_panel.group_monitor.clear_cache"),
        action: () => this._handleClearCache(),
      },
    ];
  }

  // ============================================================================
  // Main Render Method
  // ============================================================================

  /**
   * Main render method that builds the complete UI
   * Combines data table, filters, toolbar actions, and dialogs
   * @returns The complete template for the group monitor interface
   */
  protected render(): TemplateResult {
    let activeFilters = Object.values(this.controller.filters).filter(
      (f) => Array.isArray(f) && f.length,
    ).length;

    if (
      activeFilters > 0 &&
      (this.controller.timeDeltaBefore > 0 || this.controller.timeDeltaAfter > 0)
    ) {
      activeFilters++;
    }

    if (this.controller.hasTimeRangeFilter) {
      activeFilters++;
    }

    // Get filtered data once to avoid update loops
    const { filteredTelegrams, distinctValues, timeDeltaAddedCount } = this._getFilteredData();
    const historyCutOff = this.controller.historyCutOff;

    return html`
      <hass-tabs-subpage-data-table
        .narrow=${this.narrow!}
        .tabs=${[groupMonitorTab]}
        .route=${this.route!}
        .columns=${this._columns(this.narrow, this.knx.projectInfo !== null, this._haLocalize)}
        .noDataText=${this.knx.localize("component.knx.config_panel.group_monitor.waiting_message")}
        .data=${filteredTelegrams as any}
        .hasFab=${false}
        .searchLabel=${this.searchLabel}
        id="id"
        .clickable=${true}
        .initialSorting=${{
          column: this.controller.sortColumn || ("timestampIso" as TelegramRowKeys),
          direction: this.controller.sortDirection || "desc",
        }}
        @row-click=${this._handleRowClick}
        @sorting-changed=${this._handleSortingChanged}
        has-filters
        .filters=${activeFilters}
        @clear-filter=${this._handleClearFilters}
        @columns-changed=${this._handleColumnsChanged}
        .columnOrder=${
          this.narrow
            ? this._storedColumns?.narrow?.columnOrder
            : this._storedColumns?.wide?.columnOrder
        }
        .hiddenColumns=${
          this.narrow
            ? this._storedColumns?.narrow?.hiddenColumns
            : this._storedColumns?.wide?.hiddenColumns
        }
      >
        <!-- Top header -->
        ${
          this.controller.connectionError
            ? html`
                <ha-alert
                  slot="top-header"
                  .alertType=${"error"}
                  .title=${this.knx.localize("component.knx.config_panel.group_monitor.connection_error.title")}
                >
                  ${this.controller.connectionError}
                  <ha-button slot="action" @click=${this._retryConnection}>
                    ${this.knx.localize("component.knx.config_panel.group_monitor.connection_error.retry")}
                  </ha-button>
                </ha-alert>
              `
            : nothing
        }
        ${
          this.controller.storeInitializing
            ? html`
                <ha-alert
                  slot="top-header"
                  .alertType=${"info"}
                  .dismissable=${false}
                  .title=${this.knx.localize("component.knx.config_panel.group_monitor.telegram_store_initializing.title")}
                >
                  ${this.knx.localize("component.knx.config_panel.group_monitor.telegram_store_initializing.description")}
                </ha-alert>
              `
            : nothing
        }
        ${
          this.controller.isPaused
            ? html`
                <ha-alert
                  slot="top-header"
                  .alertType=${"info"}
                  .dismissable=${false}
                  .title=${this.knx.localize("component.knx.config_panel.group_monitor.paused.title")}
                >
                  ${this.knx.localize("component.knx.config_panel.group_monitor.paused.description")}
                  <ha-button slot="action" @click=${this._handlePauseToggle}>
                    ${this.knx.localize("component.knx.config_panel.group_monitor.resume")}
                  </ha-button>
                </ha-alert>
              `
            : ""
        }
        ${
          historyCutOff
            ? html`
                <ha-alert slot="top-header" .alertType=${"warning"}>
                  ${this._historyCutOffText(historyCutOff)}
                  <div class="alert-actions" slot="action">
                    ${
                      historyCutOff.scope === "recent"
                        ? html`
                            <ha-button
                              appearance="plain"
                              .disabled=${this.controller.historyLoading}
                              @click=${this._loadOlderTelegrams}
                            >
                              ${this.knx.localize("group_monitor_load_older")}
                            </ha-button>
                          `
                        : nothing
                    }
                    <ha-icon-button
                      .label=${this.knx.localize("ui.common.dismiss_alert")}
                      .path=${mdiClose}
                      @click=${this._dismissHistoryCutOff}
                    ></ha-icon-button>
                  </div>
                </ha-alert>
              `
            : nothing
        }
        ${
          this.knx.projectInfo === null && !this._projectAlertDismissed
            ? html`
                <ha-alert
                  slot="top-header"
                  .alertType=${"info"}
                  .narrow=${this.narrow}
                  .title=${this.knx.localize("component.knx.config_panel.group_monitor.project_not_loaded.title")}
                >
                  ${this.knx.localize("component.knx.config_panel.group_monitor.project_not_loaded.description")}
                  <div class="alert-actions" slot="action">
                    <ha-button appearance="plain" @click=${this._openProjectUploadDialog}>
                      ${this.knx.localize(
                        "component.knx.config_panel.dialogs.project_upload.title",
                      )}
                    </ha-button>
                    <ha-icon-button
                      .label=${this.knx.localize("ui.common.dismiss_alert")}
                      .path=${mdiClose}
                      @click=${this._dismissProjectAlert}
                    ></ha-icon-button>
                  </div>
                </ha-alert>
              `
            : nothing
        }

        <!-- Toolbar actions: individual icon buttons when wide, collapsed into
             an overflow menu when narrow so they don't overlap the search field -->
        <knx-icon-overflow-menu
          slot="toolbar-icon"
          .narrow=${this.narrow}
          .items=${this._toolbarActions}
        ></knx-icon-overflow-menu>

        <!-- Filter for Source Address -->
        <knx-list-filter
          data-filter="source"
          slot="filter-pane"
          .knx=${this.knx}
          .data=${Object.values(distinctValues.source)}
          .config=${this._sourceFilterConfig(this._haLocalize) as any}
          .selectedOptions=${this.controller.filters.source}
          .expanded=${this.controller.expandedFilter === "source"}
          .narrow=${this.narrow}
          .isMobileDevice=${this.isMobileTouchDevice}
          .filterTitle=${this.knx.localize("component.knx.config_panel.group_monitor.columns.source")}
          @selection-changed=${this._handleSourceFilterChange}
          @expanded-changed=${this._handleSourceFilterExpanded}
        ></knx-list-filter>

        <!-- Filter for Destination Address -->
        <knx-list-filter
          data-filter="destination"
          slot="filter-pane"
          .knx=${this.knx}
          .data=${Object.values(distinctValues.destination)}
          .config=${this._destinationFilterConfig(this._haLocalize) as any}
          .selectedOptions=${this.controller.filters.destination}
          .expanded=${this.controller.expandedFilter === "destination"}
          .narrow=${this.narrow}
          .isMobileDevice=${this.isMobileTouchDevice}
          .filterTitle=${this.knx.localize("component.knx.config_panel.group_monitor.columns.destination")}
          @selection-changed=${this._handleDestinationFilterChange}
          @expanded-changed=${this._handleDestinationFilterExpanded}
        ></knx-list-filter>

        <!-- Filter for Direction -->
        <knx-list-filter
          slot="filter-pane"
          .knx=${this.knx}
          .data=${Object.values(distinctValues.direction)}
          .config=${this._directionFilterConfig(this._haLocalize) as any}
          .selectedOptions=${this.controller.filters.direction}
          .pinSelectedItems=${false}
          .expanded=${this.controller.expandedFilter === "direction"}
          .narrow=${this.narrow}
          .isMobileDevice=${this.isMobileTouchDevice}
          .filterTitle=${this.knx.localize("component.knx.config_panel.group_monitor.columns.direction")}
          @selection-changed=${this._handleDirectionFilterChange}
          @expanded-changed=${this._handleDirectionFilterExpanded}
        ></knx-list-filter>

        <!-- Filter for Telegram Type -->
        <knx-list-filter
          slot="filter-pane"
          .knx=${this.knx}
          .data=${Object.values(distinctValues.telegramtype)}
          .config=${this._telegramTypeFilterConfig(this._haLocalize) as any}
          .selectedOptions=${this.controller.filters.telegramtype}
          .pinSelectedItems=${false}
          .expanded=${this.controller.expandedFilter === "telegramtype"}
          .narrow=${this.narrow}
          .isMobileDevice=${this.isMobileTouchDevice}
          .filterTitle=${this.knx.localize("component.knx.config_panel.group_monitor.columns.type")}
          @selection-changed=${this._handleTelegramTypeFilterChange}
          @expanded-changed=${this._handleTelegramTypeFilterExpanded}
        ></knx-list-filter>

        <!-- Filter for DPT -->
        <knx-list-filter
          data-filter="dpt"
          slot="filter-pane"
          .knx=${this.knx}
          .data=${this._getDptFilterData(distinctValues)}
          .config=${this._dptFilterConfig(this._haLocalize) as any}
          .selectedOptions=${this.controller.filters.dpt}
          .expanded=${this.controller.expandedFilter === "dpt"}
          .narrow=${this.narrow}
          .isMobileDevice=${this.isMobileTouchDevice}
          .filterTitle=${this.knx.localize("component.knx.config_panel.common.filter.dpt.title")}
          @selection-changed=${this._handleDptFilterChange}
          @expanded-changed=${this._handleDptFilterExpanded}
        ></knx-list-filter>

        <!-- Time-Delta Context Filter -->
        <knx-time-delta-filter
          slot="filter-pane"
          .knx=${this.knx}
          .deltaBefore=${this.controller.timeDeltaBefore}
          .deltaAfter=${this.controller.timeDeltaAfter}
          .addedCount=${timeDeltaAddedCount || 0}
          .disabled=${!this.controller.hasActiveListFilters}
          .expanded=${this.controller.expandedFilter === "timedelta"}
          @time-delta-changed=${this._handleTimeDeltaChanged}
          @expanded-changed=${this._handleTimeDeltaExpanded}
        ></knx-time-delta-filter>

        <!-- Time-Range Filter (below context time span – it behaves differently from list filters) -->
        <knx-time-range-filter
          slot="filter-pane"
          .knx=${this.knx}
          .startMs=${this.controller.timeRangeFilter?.startMs}
          .endMs=${this.controller.timeRangeFilter?.endMs}
          .loading=${this.controller.historyLoading}
          .warning=${this._historyWarningText(this.controller.historyWarning)}
          .expanded=${this.controller.expandedFilter === "timerange"}
          @time-range-changed=${this._handleTimeRangeChanged}
          @time-range-cleared=${this._handleTimeRangeCleared}
          @expanded-changed=${this._handleTimeRangeExpanded}
        ></knx-time-range-filter>
      </hass-tabs-subpage-data-table>
      <knx-row-overflow-menu></knx-row-overflow-menu>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-group-monitor": KNXGroupMonitor;
  }
}
