import {
  mdiPlus,
  mdiDownloadNetworkOutline,
  mdiMathLog,
  mdiRobot,
  mdiNetworkOutline,
  mdiTableLarge,
  mdiUnfoldLessHorizontal,
  mdiUnfoldMoreHorizontal,
} from "@mdi/js";
import type { PropertyValues, TemplateResult } from "lit";
import { LitElement, html, css, nothing } from "lit";
import { customElement, property, query, state } from "lit/decorators";
import { consume } from "@ha/common/decorators/consume";

import memoize from "memoize-one";

import { storage } from "@ha/common/decorators/storage";
import type { HASSDomCurrentTargetEvent, HASSDomEvent } from "@ha/common/dom/fire_event";
import { navigate } from "@ha/common/navigate";
import "@ha/layouts/hass-loading-screen";
import "@ha/layouts/hass-tabs-subpage";
import "@ha/layouts/hass-tabs-subpage-data-table";
import "@ha/components/ha-alert";
import "@ha/components/ha-button-toggle-group";
import "@ha/components/ha-icon-button";
import "@ha/components/input/ha-input-search";
import type { HaInputSearch } from "@ha/components/input/ha-input-search";
import type {
  DataTableColumnContainer,
  DataTableRowData,
} from "@ha/components/data-table/ha-data-table";
import { relativeTime } from "@ha/common/datetime/relative_time";

import "../components/knx-project-tree-view";
import "../components/knx-project-devices-view";
import "../layouts/knx-tabs-subpage-data";
import "../components/data-table/knx-data-table-related-label";
import "../components/data-table/filter/knx-list-filter";

import { compare } from "compare-versions";

import { apiContext, connectionContext, internationalizationContext } from "@ha/data/context";
import type { FrontendLocaleData } from "@ha/data/translation";
import type {
  HomeAssistant,
  HomeAssistantApi,
  HomeAssistantConnection,
  Route,
  ToggleButton,
} from "@ha/types";
import type { LocalizeFunc } from "@ha/common/translations/localize";
import { dptInClasses, dptToString } from "utils/dpt";
import "../components/knx-icon-overflow-menu";
import "../components/knx-row-overflow-menu";
import type { IconOverflowMenuItem } from "../components/knx-icon-overflow-menu";
import { navigateToError } from "../utils/navigation";
import type {
  SelectionChangedEvent as ListFilterSelectionChangedEvent,
  ExpandedChangedEvent as ListFilterExpandedChangedEvent,
  Config as ListFilterConfig,
} from "../components/data-table/filter/knx-list-filter";
import type { KNXProjectDevicesView } from "../components/knx-project-devices-view";
import {
  buildDeviceTree,
  filterDeviceTree,
  getDptFilterOptions,
  getLineByDevice,
  getLineFilterOptions,
  getLocationByDevice,
  getLocationFilterOptions,
  hasDeviceTreeFilterActive,
  hasReadFlag,
} from "../utils/project-structure";
import type {
  DeviceFilterOption,
  DeviceTreeFilter,
  DeviceTreeItem,
} from "../utils/project-structure";
import { getSelectableRanges } from "../utils/group-ranges";
import { dropUnavailableSelections } from "../utils/list-filters";
import { getListSearch, setListSearch } from "../utils/list-search";
import { createExposesByGroupAddressMap } from "../data/exposes-by-group";
import type { RelatedExpose } from "../data/exposes-by-group";
import { exposeGroupsContext } from "../data/knx-expose-groups-context";
import type { ExposeGroups, ExposeGroupsContextValue } from "../data/knx-expose-groups-context";
import { entitiesByGroupContext } from "../data/knx-entities-by-group-context";
import type {
  EntitiesByGroupContextValue,
  RelatedEntity,
} from "../data/knx-entities-by-group-context";
import { knxProjectContext } from "../data/knx-project-context";
import type { KNX } from "../types/knx";
import { projectTab } from "../knx-router";
import type { GroupRangeSelectionChangedEvent } from "../components/knx-project-tree-view";
import { subscribeKnxTelegrams, getGroupTelegrams } from "../services/websocket.service";
import type { GroupAddress, TelegramDict, KNXProject } from "../types/websocket";
import { KNXLogger } from "../tools/knx-logger";
import { TelegramDictFormatter } from "../utils/format";
import { buildAutomationFromKnx, openAutomationEditor } from "../utils/automation";

const logger = new KNXLogger("knx-project-view");
// Minimum XKNXProject Version needed which was used for parsing the ETS Project
const MIN_XKNXPROJECT_VERSION = "3.3.0";

/** A group address as a table row, with the extra fields the columns show and filter by. */
type GroupAddressRow = GroupAddress & {
  dpt_raw: string;
  related_exposes: RelatedExpose[];
  related_entities: RelatedEntity[];
  /** plain ids for the search filter */
  related_expose_ids: string[];
  related_entity_ids: string[];
  last_telegram?: TelegramDict;
};

type ProjectViewMode = "group_addresses" | "devices";

type DevicesFilters = Omit<DeviceTreeFilter, "searchText">;

@customElement("knx-project-view")
export class KNXProjectView extends LitElement {
  @property({ type: Object }) public hass!: HomeAssistant;

  @property({ attribute: false }) public knx!: KNX;

  @property({ type: Boolean, reflect: true }) public narrow!: boolean;

  @property({ type: Object }) public route!: Route;

  @property({ type: Boolean, reflect: true, attribute: "range-selector-hidden" })
  public rangeSelectorHidden = true;

  /** Search text of the group addresses table. */
  @state() private _search = "";

  /** Keys of the group ranges selected in the filter pane of the group addresses table. */
  @state() private _selectedRanges: string[] = [];

  @storage({
    storage: "sessionStorage",
    key: "knx-project-view-table-ranges",
    state: false,
    subscribe: false,
  })
  private _storedRanges: string[] = [];

  @state() private _groupRangeAvailable = false;

  @state() private _subscribed?: () => void;

  @state() private _lastTelegrams: Record<string, TelegramDict> = {};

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

  @consume({ context: apiContext, subscribe: true })
  private _api!: HomeAssistantApi;

  @consume({ context: connectionContext, subscribe: true })
  private _connection!: HomeAssistantConnection;

  @state()
  @consume({ context: knxProjectContext, subscribe: true })
  private _projectData: KNXProject | null = null;

  @state()
  @consume({ context: exposeGroupsContext, subscribe: true })
  private _exposeGroupsCtx: ExposeGroupsContextValue | null = null;

  @state()
  @consume({ context: entitiesByGroupContext, subscribe: true })
  private _entitiesByGroupCtx: EntitiesByGroupContextValue | null = null;

  @storage({
    key: "knx-project-view-columns",
    state: false,
    subscribe: false,
  })
  private _storedColumns?: {
    wide?: { columnOrder?: string[]; hiddenColumns?: string[] };
    narrow?: { columnOrder?: string[]; hiddenColumns?: string[] };
  };

  @storage({
    key: "knx-project-view-mode",
    state: true,
    subscribe: false,
  })
  private _viewMode: ProjectViewMode = "group_addresses";

  @state() private _devicesShowFilters = false;

  @state() private _devicesSearchText = "";

  @query("knx-project-devices-view") private _devicesView?: KNXProjectDevicesView;

  @state() private _devicesExpandedFilter: "dpt" | "location" | "line" | null = "dpt";

  @state() private _devicesFilterDpt: string[] = [];

  @state() private _devicesFilterLocation: string[] = [];

  @state() private _devicesFilterLine: string[] = [];

  @storage({
    storage: "sessionStorage",
    key: "knx-project-view-devices-filters",
    state: false,
    subscribe: false,
  })
  private _storedDevicesFilters: DevicesFilters = { dpt: [], location: [], line: [] };

  public disconnectedCallback() {
    super.disconnectedCallback();
    if (this._subscribed) {
      this._subscribed();
      this._subscribed = undefined;
    }
  }

  protected async firstUpdated() {
    getGroupTelegrams(this._api)
      .then((groupTelegrams) => {
        this._lastTelegrams = groupTelegrams;
      })
      .catch((err) => {
        logger.error("getGroupTelegrams", err);
        navigateToError(err);
      });
    this._subscribed = await subscribeKnxTelegrams(this._connection, (telegram) => {
      this.telegram_callback(telegram);
    });
  }

  /** Show the search and filters both modes were left with. */
  private _restoreFilters(): void {
    this._search = getListSearch("project-group-addresses");
    this._selectedRanges = this._storedRanges;
    this._devicesSearchText = getListSearch("project-devices");
    const { dpt, location, line } = this._storedDevicesFilters;
    this._devicesFilterDpt = dpt;
    this._devicesFilterLocation = location;
    this._devicesFilterLine = line;
  }

  protected willUpdate(changedProperties: PropertyValues): void {
    if (!this.hasUpdated) {
      this._restoreFilters();
    }
    if (changedProperties.has("_projectData")) {
      this._isGroupRangeAvailable(this._projectData);
    }
  }

  private _isGroupRangeAvailable(projectData: KNXProject | null): void {
    const projectVersion = projectData?.info.xknxproject_version ?? "0.0.0";
    logger.debug("project version: " + projectVersion);
    this._groupRangeAvailable = compare(projectVersion, MIN_XKNXPROJECT_VERSION, ">=");
  }

  protected telegram_callback(telegram: TelegramDict): void {
    // GroupValueRead telegrams carry no payload and must not count as a received value
    if (telegram.payload === null) return;
    this._lastTelegrams = {
      ...this._lastTelegrams,
      [telegram.destination]: telegram,
    };
  }

  private _columns = memoize((narrow, _localize): DataTableColumnContainer<GroupAddressRow> => {
    const addressWidth = "100px";
    const dptWidth = "82px";
    // The data table's default minimum of 150px per column would push the menu off a phone screen
    const nameWidth = narrow ? "110px" : undefined;
    const lastValueWidth = narrow ? "84px" : undefined;

    return {
      address: {
        showNarrow: true,
        filterable: true,
        sortable: true,
        title: this.knx.localize(
          "component.knx.config_panel.project.group_addresses.columns.address",
        ),
        flex: 1,
        minWidth: addressWidth,
        direction: "asc",
      },
      name: {
        showNarrow: true,
        filterable: true,
        sortable: true,
        title: this.knx.localize("ui.common.name"),
        flex: 3,
        minWidth: nameWidth,
      },
      dpt_raw: {
        showNarrow: true,
        defaultHidden: narrow,
        sortable: true,
        filterable: true,
        groupable: true,
        title: this.knx.localize("component.knx.config_panel.common.dpt"),
        flex: 1,
        minWidth: dptWidth,
        template: (ga: GroupAddress) =>
          ga.dpt
            ? html`<span style="display:inline-block;width:24px;text-align:right;"
                  >${ga.dpt.main}</span
                >${ga.dpt.sub ? "." + ga.dpt.sub.toString().padStart(3, "0") : ""} `
            : "",
      },
      lastValue: {
        showNarrow: true,
        filterable: false, // template result value isn't filterable or sortable
        sortable: false,
        title: this.knx.localize(
          "component.knx.config_panel.project.group_addresses.columns.last_value",
        ),
        flex: 2,
        minWidth: lastValueWidth,
        template: (ga: GroupAddressRow) => {
          const lastTelegram = ga.last_telegram;
          if (!lastTelegram) return "";
          const payload = TelegramDictFormatter.payload(lastTelegram);
          if (lastTelegram.value == null) return html`<code>${payload}</code>`;
          return html`<div title=${payload}>
            ${TelegramDictFormatter.valueWithUnit(lastTelegram)}
          </div>`;
        },
      },
      updated: {
        showNarrow: true,
        defaultHidden: narrow,
        filterable: false, // template result value isn't filterable or sortable
        sortable: false,
        title: this.knx.localize(
          "component.knx.config_panel.project.group_addresses.columns.updated",
        ),
        flex: 1,
        template: (ga: GroupAddressRow) => {
          const lastTelegram = ga.last_telegram;
          if (!lastTelegram) return "";
          const tooltip = `${TelegramDictFormatter.dateWithMilliseconds(lastTelegram)}\n\n${lastTelegram.source} ${lastTelegram.source_name}`;
          return html`<div title=${tooltip}>
            ${relativeTime(new Date(lastTelegram.timestamp), this._locale)}
          </div>`;
        },
      },
      related: {
        showNarrow: true,
        defaultHidden: narrow,
        filterable: false, // template result value isn't filterable or sortable
        sortable: false,
        title: this.knx.localize("ui.dialogs.entity_registry.related"),
        flex: 2,
        template: (ga) =>
          ga.related_entities.length || ga.related_exposes.length
            ? html`<knx-data-table-related-label
                .entities=${ga.related_entities}
                .exposes=${ga.related_exposes}
              ></knx-data-table-related-label>`
            : nothing,
      },
      related_entity_ids: {
        hidden: true,
        filterable: true,
        sortable: false,
        title: "Entities",
      },
      related_expose_ids: {
        hidden: true,
        filterable: true,
        sortable: false,
        title: "Exposes",
      },
      actions: {
        lastFixed: true,
        showNarrow: true,
        title: "",
        label: this.knx.localize("ui.panel.config.generic.headers.actions"),
        type: "overflow-menu",
        template: (ga: GroupAddress) => this._groupAddressMenu(ga),
      },
    };
  });

  private _groupAddressMenu(groupAddress: GroupAddress): TemplateResult {
    const items: IconOverflowMenuItem[] = [];

    // Add menu item to view telegrams for this group address
    items.push({
      path: mdiMathLog,
      label: this.knx.localize("component.knx.config_panel.project.group_addresses.view_telegrams"),
      action: () => {
        navigate(`/knx/group_monitor?destination=${groupAddress.address}`);
      },
    });

    // Only a device with the read flag set on a linked object answers a read request;
    // the answer then shows up in the "Last value" column via the telegram subscription.
    if (this._projectData && hasReadFlag(groupAddress, this._projectData.communication_objects)) {
      items.push({
        path: mdiDownloadNetworkOutline,
        label: this.knx.localize("component.knx.config_panel.common.read_value"),
        action: () => {
          this._api.callService("knx", "read", { address: groupAddress.address });
        },
      });
    }

    items.push({
      path: mdiRobot,
      label: this.knx.localize("ui.panel.config.automation.picker.add_automation"),
      action: () => {
        openAutomationEditor(
          buildAutomationFromKnx({
            destination: groupAddress.address,
            destinationName: groupAddress.name,
          }),
        );
      },
    });

    if (groupAddress.dpt) {
      if (groupAddress.dpt.main === 1) {
        items.push({
          path: mdiPlus,
          label: this.knx.localize("component.knx.config_panel.common.create_binary_sensor"),
          action: () => {
            navigate(
              "/knx/entities/create/binary_sensor?knx.ga_sensor.state=" + groupAddress.address,
            );
          },
        });
      } else if (dptInClasses(groupAddress.dpt, ["numeric", "string"], this.knx.dptMetadata)) {
        items.push({
          path: mdiPlus,
          label:
            this.knx.localize("component.knx.config_panel.common.create_sensor") ?? "Create Sensor",
          action: () => {
            const dptString = groupAddress.dpt
              ? `${groupAddress.dpt.main}${groupAddress.dpt.sub !== null ? "." + groupAddress.dpt.sub.toString().padStart(3, "0") : ""}`
              : "";
            navigate(
              `/knx/entities/create/sensor?knx.ga_sensor.state=${groupAddress.address}` +
                `${dptString ? `&knx.ga_sensor.dpt=${dptString}` : ""}`,
            );
          },
        });
      }
    }
    return html` <knx-icon-overflow-menu narrow shared .items=${items}></knx-icon-overflow-menu> `;
  }

  // The last telegrams are part of the row data on purpose: the data table only re-renders
  // its rows when `data` changes, so templates reading view state would show stale values.
  private _getRows = memoize(
    (
      visibleGroupAddresses: string[],
      groupAddresses: Record<string, GroupAddress>,
      exposeGroups: ExposeGroups | null,
      entitiesByGroup: EntitiesByGroupContextValue["groups"] | null,
      lastTelegrams: Record<string, TelegramDict>,
    ): GroupAddressRow[] => {
      const exposesByGA = exposeGroups ? createExposesByGroupAddressMap(exposeGroups) : null;
      const filtered = !visibleGroupAddresses.length
        ? // if none is set, default to show all
          Object.values(groupAddresses)
        : visibleGroupAddresses
            .map((key) => groupAddresses[key])
            .filter((ga): ga is GroupAddress => !!ga);
      return filtered.map((ga) => {
        const relatedEntities = entitiesByGroup?.[ga.address] ?? [];
        const relatedExposes = exposesByGA?.[ga.address] ?? [];
        return {
          ...ga,
          dpt_raw: dptToString(ga.dpt),
          related_exposes: relatedExposes,
          related_expose_ids: relatedExposes.map((expose) => expose.entity_id),
          related_entities: relatedEntities,
          related_entity_ids: relatedEntities.map((entity) => entity.entity_id),
          last_telegram: lastTelegrams[ga.address],
        };
      });
    },
  );

  private _selectableRanges = memoize(getSelectableRanges);

  /** The selected ranges the filter pane offers - eg. without those of a previous project. */
  private _getActiveRanges = memoize(
    (
      selectedRanges: string[],
      groupRanges: KNXProject["group_ranges"],
      groupRangeAvailable: boolean,
    ): string[] =>
      groupRangeAvailable
        ? selectedRanges.filter((key) => this._selectableRanges(groupRanges).has(key))
        : [],
  );

  private _getVisibleGroupAddresses = memoize(
    (activeRanges: string[], groupRanges: KNXProject["group_ranges"]): string[] =>
      activeRanges.length
        ? [...this._selectableRanges(groupRanges)].flatMap(([key, groupAddresses]) =>
            activeRanges.includes(key) ? groupAddresses : [],
          )
        : [],
  );

  private _setSelectedRanges(selectedRanges: string[]): void {
    this._selectedRanges = selectedRanges;
    this._storedRanges = selectedRanges;
  }

  private _rangeSelectionChanged(ev: HASSDomEvent<GroupRangeSelectionChangedEvent>): void {
    this._setSelectedRanges(ev.detail.selectedRanges);
  }

  private _clearRanges(): void {
    this._setSelectedRanges([]);
  }

  private _searchChanged(ev: HASSDomEvent<HASSDomEvents["search-changed"]>): void {
    this._search = ev.detail.value;
    setListSearch("project-group-addresses", ev.detail.value);
  }

  // Column settings changed on a phone stored `actions` as hidden without the user choosing
  // it, and the settings dialog doesn't list it to show it again.
  private _narrowHiddenColumns = memoize((hiddenColumns?: string[]): string[] | undefined =>
    hiddenColumns?.filter((column) => column !== "actions"),
  );

  protected render(): TemplateResult {
    if (!this.knx.projectInfo) {
      return this._renderError(
        "info",
        this.knx.localize("component.knx.config_panel.project.upload_description"),
      );
    }
    if (!this._projectData) {
      return html`
        <hass-loading-screen .message=${"Loading KNX project data."}></hass-loading-screen>
      `;
    }
    return this._viewMode === "devices"
      ? this._renderDevices(this._projectData)
      : html`${this._renderTable(this._projectData)}
          <knx-row-overflow-menu></knx-row-overflow-menu>`;
  }

  private _viewToggleButtons = memoize((narrow: boolean, _localize: unknown): ToggleButton[] => [
    {
      value: "group_addresses",
      // ha-button-toggle-group renders either the icon or the label text
      ...(narrow ? { iconPath: mdiTableLarge } : {}),
      label: this.knx.localize("component.knx.config_panel.common.group_addresses"),
    },
    {
      value: "devices",
      ...(narrow ? { iconPath: mdiNetworkOutline } : {}),
      label: this.knx.localize("component.knx.config_panel.project.devices.title"),
    },
  ]);

  private _renderViewToggle(): TemplateResult {
    return html`<ha-button-toggle-group
      slot="toolbar-icon"
      size="s"
      variant="neutral"
      .buttons=${this._viewToggleButtons(this.narrow, this._haLocalize)}
      .active=${this._viewMode}
      @value-changed=${this._viewModeChanged}
    ></ha-button-toggle-group>`;
  }

  private _viewModeChanged(ev: HASSDomEvent<{ value?: string }>): void {
    if (!ev.detail.value || ev.detail.value === this._viewMode) {
      return;
    }
    this._viewMode = ev.detail.value as ProjectViewMode;
  }

  private _renderError(alertType: "error" | "info", message: string): TemplateResult {
    return html` <hass-tabs-subpage .tabs=${[projectTab]}
      ><ha-alert alert-type=${alertType}> ${message} </ha-alert></hass-tabs-subpage
    >`;
  }

  private _renderTable(projectData: KNXProject): TemplateResult {
    const activeRanges = this._getActiveRanges(
      this._selectedRanges,
      projectData.group_ranges,
      this._groupRangeAvailable,
    );
    const visibleGroupAddresses = this._getVisibleGroupAddresses(
      activeRanges,
      projectData.group_ranges,
    );
    const filtered = this._getRows(
      visibleGroupAddresses,
      projectData.group_addresses,
      this._exposeGroupsCtx?.groups ?? null, // pass null when groups are unavailable to stabilize memoize inputs
      this._entitiesByGroupCtx?.groups ?? null,
      this._lastTelegrams,
    );

    // Rows are keyed by address so a telegram updates a row in place instead of replacing
    // its DOM, which would close an open overflow menu.
    return html` <hass-tabs-subpage-data-table
      .narrow=${this.narrow}
      .route=${this.route}
      .tabs=${[projectTab]}
      .columns=${this._columns(this.narrow, this._haLocalize)}
      .data=${filtered as DataTableRowData[]}
      .id=${"address"}
      .hasFab=${false}
      .searchLabel=${this.knx.localize("ui.components.data-table.search")}
      .clickable=${false}
      .hasFilters=${this._groupRangeAvailable}
      .filters=${visibleGroupAddresses.length}
      @clear-filter=${this._clearRanges}
      .filter=${this._search}
      @search-changed=${this._searchChanged}
      @columns-changed=${this._handleColumnsChanged}
      .columnOrder=${
        this.narrow
          ? this._storedColumns?.narrow?.columnOrder
          : this._storedColumns?.wide?.columnOrder
      }
      .hiddenColumns=${
        this.narrow
          ? this._narrowHiddenColumns(this._storedColumns?.narrow?.hiddenColumns)
          : this._storedColumns?.wide?.hiddenColumns
      }
    >
      ${this._renderViewToggle()}
      ${
        this._groupRangeAvailable
          ? html`
              <knx-project-tree-view
                slot="filter-pane"
                .data=${projectData}
                .selectedRanges=${activeRanges}
                @knx-group-range-selection-changed=${this._rangeSelectionChanged}
              ></knx-project-tree-view>
            `
          : nothing
      }
    </hass-tabs-subpage-data-table>`;
  }

  private _devicesTree = memoize((projectData: KNXProject): DeviceTreeItem[] =>
    buildDeviceTree(projectData),
  );

  private _locationByDevice = memoize(getLocationByDevice);

  private _lineByDevice = memoize((projectData: KNXProject) =>
    getLineByDevice(
      projectData.topology ?? null,
      Object.values(projectData.devices).map((device) => device.individual_address),
    ),
  );

  private _dptFilterOptions = memoize(
    (deviceTree: DeviceTreeItem[], dptMetadata: KNX["dptMetadata"]): DeviceFilterOption[] =>
      getDptFilterOptions(deviceTree).map((option) => ({
        ...option,
        secondary: dptMetadata[option.id]?.name ?? undefined,
      })),
  );

  private _locationFilterOptions = memoize(
    (locationByDevice: ReturnType<typeof getLocationByDevice>) =>
      getLocationFilterOptions(locationByDevice),
  );

  private _lineFilterOptions = memoize((lineByDevice: ReturnType<typeof getLineByDevice>) =>
    getLineFilterOptions(lineByDevice),
  );

  private _deviceFilterConfig = memoize(
    (_localize: unknown): ListFilterConfig<DeviceFilterOption> => ({
      idField: {
        filterable: false,
        sortable: false,
        mapper: (item: DeviceFilterOption) => item.id,
      },
      primaryField: {
        fieldName: this.knx.localize("ui.common.name"),
        filterable: true,
        sortable: true,
        sortAscendingText: this.knx.localize("component.knx.config_panel.common.sort.ascending"),
        sortDescendingText: this.knx.localize("component.knx.config_panel.common.sort.descending"),
        sortDefaultDirection: "asc",
        mapper: (item: DeviceFilterOption) => item.name,
      },
      secondaryField: {
        filterable: true,
        sortable: false,
        mapper: (item: DeviceFilterOption) => item.secondary,
      },
      badgeField: {
        filterable: false,
        sortable: false,
        mapper: (item: DeviceFilterOption) => String(item.count),
      },
    }),
  );

  private _getActiveDevicesFilters = memoize(
    (
      projectData: KNXProject,
      dptMetadata: KNX["dptMetadata"],
      dpt: string[],
      location: string[],
      line: string[],
    ): DevicesFilters =>
      dropUnavailableSelections(
        { dpt, location, line },
        {
          dpt: this._dptFilterOptions(this._devicesTree(projectData), dptMetadata),
          location: this._locationFilterOptions(
            this._locationByDevice(projectData.locations ?? null),
          ),
          line: this._lineFilterOptions(this._lineByDevice(projectData)),
        },
      ) as DevicesFilters,
  );

  /** The device filters without selections the filter pane does not offer. */
  private _activeDevicesFilters(projectData: KNXProject): DevicesFilters {
    return this._getActiveDevicesFilters(
      projectData,
      this.knx.dptMetadata,
      this._devicesFilterDpt,
      this._devicesFilterLocation,
      this._devicesFilterLine,
    );
  }

  /** Applies and stores a change; selections not offered anymore are dropped by that. */
  private _changeDevicesFilters(changes: Partial<DevicesFilters>): void {
    const filters = { ...this._activeDevicesFilters(this._projectData!), ...changes };
    this._devicesFilterDpt = filters.dpt;
    this._devicesFilterLocation = filters.location;
    this._devicesFilterLine = filters.line;
    this._storedDevicesFilters = filters;
  }

  /** Keeps the page's filter visibility in sync with the shared shell across rerenders. */
  private _devicesShowFiltersChanged(
    ev: HASSDomEvent<HASSDomEvents["show-filters-changed"]>,
  ): void {
    this._devicesShowFilters = ev.detail.value;
  }

  /** Resets domain filters while retaining search text and the open filter pane. */
  private _clearDevicesFilters(): void {
    this._changeDevicesFilters({ dpt: [], location: [], line: [] });
  }

  private _devicesDptSelectionChanged(ev: HASSDomEvent<ListFilterSelectionChangedEvent>): void {
    this._changeDevicesFilters({ dpt: ev.detail.value });
  }

  private _devicesLocationSelectionChanged(
    ev: HASSDomEvent<ListFilterSelectionChangedEvent>,
  ): void {
    this._changeDevicesFilters({ location: ev.detail.value });
  }

  private _devicesLineSelectionChanged(ev: HASSDomEvent<ListFilterSelectionChangedEvent>): void {
    this._changeDevicesFilters({ line: ev.detail.value });
  }

  private _devicesFilterExpandedChanged(ev: HASSDomEvent<ListFilterExpandedChangedEvent>): void {
    const filterId = (ev.currentTarget as HTMLElement).getAttribute("data-filter") as
      "dpt" | "location" | "line";
    if (ev.detail.expanded) {
      this._devicesExpandedFilter = filterId;
    } else if (this._devicesExpandedFilter === filterId) {
      this._devicesExpandedFilter = null;
    }
  }

  private _renderDevicesFilters(projectData: KNXProject, filters: DevicesFilters): TemplateResult {
    const config = this._deviceFilterConfig(this._haLocalize);
    const deviceTree = this._devicesTree(projectData);
    return html`
      <knx-list-filter
        data-filter="dpt"
        .knx=${this.knx}
        .data=${this._dptFilterOptions(deviceTree, this.knx.dptMetadata)}
        .config=${config}
        .selectedOptions=${filters.dpt}
        .expanded=${this._devicesExpandedFilter === "dpt"}
        .narrow=${this.narrow}
        .filterTitle=${this.knx.localize("component.knx.config_panel.common.filter.dpt.title")}
        @selection-changed=${this._devicesDptSelectionChanged}
        @expanded-changed=${this._devicesFilterExpandedChanged}
      ></knx-list-filter>
      ${
        projectData.locations
          ? html`<knx-list-filter
              data-filter="location"
              .knx=${this.knx}
              .data=${this._locationFilterOptions(
                this._locationByDevice(projectData.locations ?? null),
              )}
              .config=${config}
              .selectedOptions=${filters.location}
              .expanded=${this._devicesExpandedFilter === "location"}
              .narrow=${this.narrow}
              .filterTitle=${this.knx.localize(
                "component.knx.config_panel.project.devices.locations",
              )}
              @selection-changed=${this._devicesLocationSelectionChanged}
              @expanded-changed=${this._devicesFilterExpandedChanged}
            ></knx-list-filter>`
          : nothing
      }
      <knx-list-filter
        data-filter="line"
        .knx=${this.knx}
        .data=${this._lineFilterOptions(this._lineByDevice(projectData))}
        .config=${config}
        .selectedOptions=${filters.line}
        .expanded=${this._devicesExpandedFilter === "line"}
        .narrow=${this.narrow}
        .filterTitle=${this.knx.localize("component.knx.config_panel.project.devices.lines")}
        @selection-changed=${this._devicesLineSelectionChanged}
        @expanded-changed=${this._devicesFilterExpandedChanged}
      ></knx-list-filter>
    `;
  }

  private _devicesMatchingCount = memoize(
    (projectData: KNXProject, searchText: string, filters: DevicesFilters): number =>
      filterDeviceTree(
        this._devicesTree(projectData),
        { searchText, ...filters },
        this._locationByDevice(projectData.locations ?? null),
        this._lineByDevice(projectData),
      ).length,
  );

  /** Stores input from the search control, wherever the shell places it. */
  private _devicesSearchChanged(ev: HASSDomCurrentTargetEvent<HaInputSearch>): void {
    this._devicesSearchText = ev.currentTarget.value ?? "";
    setListSearch("project-devices", this._devicesSearchText);
  }

  private _devicesExpandAll(): void {
    this._devicesView?.expandAll();
  }

  private _devicesCollapseAll(): void {
    this._devicesView?.collapseAll();
  }

  /** Supplies a single search control for the wide toolbar and narrow page header. */
  private _renderDevicesSearch(): TemplateResult {
    return html`<ha-input-search
      slot="toolbar-search"
      appearance="outlined"
      .placeholder=${this.knx.localize("ui.components.data-table.search")}
      .value=${this._devicesSearchText}
      @input=${this._devicesSearchChanged}
    ></ha-input-search>`;
  }

  /** Supplies result information and tree actions; filter controls belong to the shared shell. */
  private _renderDevicesActions(projectData: KNXProject, filters: DevicesFilters): TemplateResult {
    const filterActive = hasDeviceTreeFilterActive({
      searchText: this._devicesSearchText,
      ...filters,
    });
    return html`<div slot="toolbar-trailing" class="devices-actions">
      ${
        filterActive
          ? html`<span class="result-count">
              ${this.knx.localize("ui.components.data-table.hidden", {
                number:
                  this._devicesTree(projectData).length -
                  this._devicesMatchingCount(projectData, this._devicesSearchText, filters),
              })}
            </span>`
          : nothing
      }
      <ha-icon-button
        .path=${mdiUnfoldMoreHorizontal}
        .label=${this.knx.localize("ui.components.subpage-data-table.expand_all_groups")}
        @click=${this._devicesExpandAll}
      ></ha-icon-button>
      <ha-icon-button
        .path=${mdiUnfoldLessHorizontal}
        .label=${this.knx.localize("ui.components.subpage-data-table.collapse_all_groups")}
        @click=${this._devicesCollapseAll}
      ></ha-icon-button>
    </div>`;
  }

  /** Uses `knx-tabs-subpage-data` for layout while this page retains device data, filters and tree state. */
  private _renderDevices(projectData: KNXProject): TemplateResult {
    const filters = this._activeDevicesFilters(projectData);
    const exposesByGA = this._exposeGroupsCtx?.groups
      ? createExposesByGroupAddressMap(this._exposeGroupsCtx.groups)
      : null;
    return html`<knx-tabs-subpage-data
      .hass=${this.hass}
      .narrow=${this.narrow}
      .route=${this.route}
      .tabs=${[projectTab]}
      .hasFilters=${true}
      .filters=${Object.values(filters).filter((selected) => selected.length).length}
      .showFilters=${this._devicesShowFilters}
      .resultCount=${this._devicesMatchingCount(projectData, this._devicesSearchText, filters)}
      @show-filters-changed=${this._devicesShowFiltersChanged}
      @clear-filter=${this._clearDevicesFilters}
    >
      ${this._renderViewToggle()} ${this._renderDevicesSearch()}
      ${this._renderDevicesActions(projectData, filters)}
      <div slot="filter-pane">${this._renderDevicesFilters(projectData, filters)}</div>
      <knx-project-devices-view
        .hass=${this.hass}
        .knx=${this.knx}
        .data=${projectData}
        .lastTelegrams=${this._lastTelegrams}
        .narrow=${this.narrow}
        .searchText=${this._devicesSearchText}
        .filterDpt=${filters.dpt}
        .filterLocation=${filters.location}
        .filterLine=${filters.line}
        .locationByDevice=${this._locationByDevice(projectData.locations ?? null)}
        .lineByDevice=${this._lineByDevice(projectData)}
        .entitiesByGroup=${this._entitiesByGroupCtx?.groups ?? null}
        .exposesByGA=${exposesByGA}
      ></knx-project-devices-view>
    </knx-tabs-subpage-data>`;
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
    // The table applied the change itself - pass it the columns without a hidden `actions`
    if (this.narrow) this.requestUpdate();
  }

  static styles = css`
    hass-loading-screen {
      --app-header-background-color: var(--sidebar-background-color);
      --app-header-text-color: var(--sidebar-text-color);
    }

    :host {
      display: block;
      height: 100%;
    }

    knx-project-devices-view {
      height: 100%;
      overflow-y: auto;
      /* Contain sticky device headers so they do not cover the overlay scrollbar. */
      isolation: isolate;
    }

    /* Expanded list filters divide the available pane/dialog height as flex children. */
    [slot="filter-pane"] {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
    }

    .devices-actions {
      display: flex;
      align-items: center;
      gap: var(--ha-space-4, 16px);
      white-space: nowrap;
      color: var(--secondary-text-color);
    }

    :host([narrow]) ha-button-toggle-group {
      /* small gap between the search field and the view toggle */
      margin-inline-start: 4px;
    }

    .result-count {
      flex: 0 0 auto;
      font-size: 0.85rem;
      color: var(--secondary-text-color);
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-project-view": KNXProjectView;
  }
}
