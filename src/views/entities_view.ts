import {
  mdiAutoFix,
  mdiDelete,
  mdiInformationOffOutline,
  mdiInformationSlabCircleOutline,
  mdiPencilOutline,
  mdiPlus,
} from "@mdi/js";

import { consume } from "@ha/common/decorators/consume";
import { consumeEntityStates } from "@ha/common/decorators/consume-context-entry";
import type { TemplateResult, PropertyValues } from "lit";
import { LitElement, html, nothing } from "lit";
import { customElement, property, query, state } from "lit/decorators";

import type { HassEntityState } from "home-assistant-js-websocket";
import memoize from "memoize-one";

import "@ha/components/data-table/ha-data-table-labels";
import "@ha/components/ha-alert";
import "@ha/components/ha-button";
import "@ha/components/ha-icon";
import "@ha/components/ha-icon-button";
import "@ha/components/ha-state-icon";
import "@ha/components/ha-svg-icon";

import { storage } from "@ha/common/decorators/storage";
import type { HASSDomEvent } from "@ha/common/dom/fire_event";
import { fireEvent } from "@ha/common/dom/fire_event";
import { mainWindow } from "@ha/common/dom/get_main_window";
import { computeDomain } from "@ha/common/entity/compute_domain";
import { navigate, replaceCurrentUrl } from "@ha/common/navigate";
import type {
  DataTableColumnContainer,
  HaDataTable,
  SortingChangedEvent,
} from "@ha/components/data-table/ha-data-table";
import {
  apiContext,
  areasContext,
  devicesContext,
  fullEntitiesContext,
  internationalizationContext,
  labelsContext,
} from "@ha/data/context";
import type { DataTableFiltersValues } from "@ha/data/data_table_filters";
import type { EntityRegistryEntry } from "@ha/data/entity/entity_registry";
import type { LabelRegistryEntry } from "@ha/data/label/label_registry";
import { showAlertDialog, showConfirmationDialog } from "@ha/dialogs/generic/show-dialog-box";
import "@ha/layouts/hass-loading-screen";
import "@ha/layouts/hass-tabs-subpage-data-table";
import type { HaTabsSubpageDataTable } from "@ha/layouts/hass-tabs-subpage-data-table";
import type { HomeAssistant, HomeAssistantApi, Route } from "@ha/types";
import type { LocalizeFunc } from "@ha/common/translations/localize";
import "../components/knx-row-overflow-menu";
import { iconMenuColumnWidth } from "../components/knx-icon-overflow-menu";
import type { IconOverflowMenuItem } from "../components/knx-icon-overflow-menu";

import "../components/data-table/filter/knx-list-filter";
import "../components/data-table/knx-data-table-ga-label";

import type { Config as ListFilterConfig } from "../components/data-table/filter/knx-list-filter";
import {
  createGroupAddressesByEntityMap,
  type EntityGroupAddresses,
} from "../data/groups-by-entity";
import {
  entitiesByGroupContext,
  type EntitiesByGroupContextValue,
} from "../data/knx-entities-by-group-context";
import { knxProjectContext } from "../data/knx-project-context";
import { entitiesTab } from "../knx-router";
import { deleteEntity } from "../services/websocket.service";
import { KNXLogger } from "../tools/knx-logger";
import type { SupportedPlatform } from "../types/entity_data";
import type { KNX } from "../types/knx";
import type { KNXProject } from "../types/websocket";
import { getPlatformStyle } from "../utils/common";
import { takeCreatedEntity } from "../utils/created-entity";
import { scrollDataTableRowIntoView } from "../utils/data-table-row";
import { dropUnavailableSelections } from "../utils/list-filters";
import { getListSearch, setListSearch } from "../utils/list-search";

const logger = new KNXLogger("knx-entities-view");

export interface EntityRow extends EntityRegistryEntry {
  entityState?: HassEntityState;
  friendly_name: string;
  device_name: string;
  area_name: string;
  disabled: boolean;
  group_addresses: string[];
  group_address_names: (string | undefined)[];
  label_entries: LabelRegistryEntry[];
  domain: string;
  /** the search shown, for a created entity to match it whatever it is */
  search_match?: string;
}
interface AreaFilterItem {
  id: string;
  name: string;
}

interface DeviceFilterItem {
  id: string;
  name: string;
}

interface DomainFilterItem {
  id: string;
  name: string;
}

interface LabelFilterItem {
  id: string;
  name: string;
}

@customElement("knx-entities-view")
export class KNXEntitiesView extends LitElement {
  @property({ type: Object }) public hass!: HomeAssistant;

  @consume({ context: apiContext, subscribe: true })
  private _api!: HomeAssistantApi;

  @property({ attribute: false }) public knx!: KNX;

  @property({ type: Boolean, reflect: true }) public narrow!: boolean;

  @property({ type: Object }) public route?: Route;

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
  @consume({ context: entitiesByGroupContext, subscribe: true })
  private _entitiesByGroupCtx: EntitiesByGroupContextValue | null = null;

  @state()
  @consume({ context: knxProjectContext, subscribe: true })
  private _projectData: KNXProject | null = null;

  @state()
  @consume({
    context: fullEntitiesContext,
    subscribe: true,
    transform: function (this: KNXEntitiesView, entities: EntityRegistryEntry[]) {
      const byGroup = this._entitiesByGroupCtx?.groups;
      if (!byGroup || !entities.length) {
        return [];
      }
      const groupAddressesByEntity = this._getGroupAddressesByEntity(byGroup);
      return entities.filter((entry) => groupAddressesByEntity[entry.entity_id]);
    },
    watch: ["_entitiesByGroupCtx"],
  })
  private _knx_entities: EntityRegistryEntry[] = [];

  // Registries the rows and filters are built from; undefined until the contexts answer.
  @state()
  @consume({ context: devicesContext, subscribe: true })
  private _devices?: HomeAssistant["devices"];

  @state()
  @consume({ context: areasContext, subscribe: true })
  private _areas?: HomeAssistant["areas"];

  @state()
  @consume({ context: labelsContext, subscribe: true })
  private _labels: LabelRegistryEntry[] = [];

  // The filters and search shown. A link's are not stored, so they don't replace the user's.
  @state() private _filters: DataTableFiltersValues = {};

  @state() private _search = "";

  @storage({
    storage: "sessionStorage",
    key: "knx-entities-view-table-filters",
    state: false,
    subscribe: false,
  })
  private _storedFilters: DataTableFiltersValues = {};

  // The entity just created - shown even if the filters or search would hide it, until one
  // of them is changed or the list is left.
  @state() private _alwaysShownEntityId?: string;

  @state() private _expandedFilter?: string;

  @storage({ key: "knx-entities-view-table-grouping", state: false, subscribe: false })
  private _activeGrouping = "domain"; // default grouping by domain

  @storage({ key: "knx-entities-view-table-sort", state: false, subscribe: false })
  private _activeSorting?: SortingChangedEvent;

  @storage({
    key: "knx-entities-view-columns",
    state: false,
    subscribe: false,
  })
  private _storedColumns?: {
    wide?: { columnOrder?: string[]; hiddenColumns?: string[] };
    narrow?: { columnOrder?: string[]; hiddenColumns?: string[] };
  };

  /** Show what a link asks for - or the filters and search the list was left with. */
  private _restoreFilters(): void {
    const deviceId = new URLSearchParams(mainWindow.location.search).get("device_id");
    this._filters = deviceId ? { device: [deviceId] } : this._storedFilters;
    this._search = deviceId ? "" : getListSearch("entities");
    this._alwaysShownEntityId = this._createdEntityId;
  }

  /**
   * Store the filters and search shown, after the user changed one of them. The link they
   * came by is done then - coming back to its URL would override the user's choice.
   */
  private _storeFilters(): void {
    this._storedFilters = this._filters;
    setListSearch("entities", this._search);
    this._alwaysShownEntityId = undefined;
    const url = new URL(mainWindow.location.href);
    if (url.searchParams.has("device_id")) {
      url.searchParams.delete("device_id");
      replaceCurrentUrl(`${url.pathname}${url.search}${url.hash}`);
    }
  }

  protected updated(_changedProps: PropertyValues): void {
    if (this._createdEntityId && !this._createdRowScrolled) {
      this._markCreatedRow(this._createdEntityId);
    }
  }

  // The entity just created in the create flow - its row is marked until the next
  // interaction with the list, or until the list is left.
  private _createdEntityId?: string;

  private _createdRowScrolled = false;

  @query("hass-tabs-subpage-data-table") private _subpage?: HaTabsSubpageDataTable;

  public connectedCallback(): void {
    super.connectedCallback();
    this._createdEntityId = takeCreatedEntity();
    this._createdRowScrolled = false;
    if (this._createdEntityId) {
      this.addEventListener("pointerdown", this._unmarkCreatedRow);
      this.addEventListener("keydown", this._unmarkCreatedRow);
    }
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._unmarkCreatedRow();
  }

  private async _getDataTable(): Promise<HaDataTable | null | undefined> {
    const subpage = this._subpage;
    await subpage?.updateComplete;
    return subpage?.shadowRoot?.querySelector("ha-data-table");
  }

  /**
   * Mark the row of the created entity with the `activeRowId` of the data table and scroll
   * it into view. The filters and search are left as the user set them - they don't hide
   * the row, see `_alwaysShownEntityId`.
   */
  private async _markCreatedRow(entityId: string): Promise<void> {
    // rows are identified by their registry id
    const rowId = this._knx_entities.find((entry) => entry.entity_id === entityId)?.id;
    if (!rowId) return; // not in the registry yet
    const dataTable = await this._getDataTable();
    if (!dataTable || this._createdEntityId !== entityId) return;
    dataTable.activeRowId = rowId;
    if (this._createdRowScrolled) return;
    this._createdRowScrolled = true;
    await scrollDataTableRowIntoView(
      dataTable,
      rowId,
      () => this._createdEntityId !== entityId || dataTable.activeRowId !== rowId,
    );
  }

  private _unmarkCreatedRow = async (): Promise<void> => {
    if (!this._createdEntityId) return;
    this._createdEntityId = undefined;
    this.removeEventListener("pointerdown", this._unmarkCreatedRow);
    this.removeEventListener("keydown", this._unmarkCreatedRow);
    const dataTable = await this._getDataTable();
    if (dataTable && !this._createdEntityId) {
      dataTable.activeRowId = undefined;
    }
  };

  private _getGroupAddressesByEntity = memoize(
    (
      entitiesByGroup: EntitiesByGroupContextValue["groups"] | undefined,
    ): Record<string, EntityGroupAddresses> =>
      createGroupAddressesByEntityMap(entitiesByGroup, { ui: true, yaml: false }),
  );

  private _getEntityIds = memoize((entries: EntityRegistryEntry[]): string[] =>
    entries.map((entry) => entry.entity_id),
  );

  // protected: only read through the `entityIdPath` below
  protected get _knxEntityIds(): string[] {
    return this._getEntityIds(this._knx_entities);
  }

  // The states of the listed entities; only replaced when one of them changes, so the rows
  // (and with them the data table) are rebuilt on relevant state updates only.
  // null while the states are loading.
  @state()
  @consumeEntityStates({ entityIdPath: ["_knxEntityIds"] })
  private _entityStates?: Record<string, HassEntityState> | null;

  private _computeRows = memoize(
    (
      entries: EntityRegistryEntry[],
      labels: LabelRegistryEntry[],
      groupAddressesByEntity: Record<string, EntityGroupAddresses>,
      projectData: KNXProject | null,
      entityStates: Record<string, HassEntityState> | null | undefined,
      devices: HomeAssistant["devices"] | undefined,
      areas: HomeAssistant["areas"] | undefined,
      haLocalize: LocalizeFunc,
    ): EntityRow[] =>
      entries.map((entry) => {
        const entityState: HassEntityState | undefined = entityStates?.[entry.entity_id]; // undefined for disabled entities
        const device = entry.device_id ? devices?.[entry.device_id] : undefined;
        const areaId = entry.area_id ?? device?.area_id;
        const area = areaId ? areas?.[areaId] : undefined;
        const labelEntries = entry.labels
          .map((labelId) => labels.find((label) => label.label_id === labelId))
          .filter((label): label is LabelRegistryEntry => Boolean(label));
        const groupAddresses = Array.from(groupAddressesByEntity[entry.entity_id]?.groups ?? []);
        const domain = computeDomain(entry.entity_id);
        // HA's localize on purpose: domains without a loaded title fall back to the domain name.
        const domainName = haLocalize(`component.${domain}.title`) || domain;
        return {
          ...entry,
          entityState,
          friendly_name:
            entityState?.attributes.friendly_name ?? entry.name ?? entry.original_name ?? "",
          device_name: device?.name_by_user ?? device?.name ?? "",
          area_name: area?.name ?? "",
          disabled: !!entry.disabled_by,
          group_addresses: groupAddresses,
          // matched by index with group_addresses
          group_address_names: groupAddresses.map((ga) => projectData?.group_addresses[ga]?.name),
          label_entries: labelEntries,
          domain: domainName,
        };
      }),
  );

  private _filterEntities = memoize(
    (
      entities: EntityRow[],
      filters: DataTableFiltersValues,
      alwaysShownEntityId: string | undefined,
      search: string,
      devices: HomeAssistant["devices"] | undefined,
    ): EntityRow[] => {
      let result = entities;

      // Apply filter panel filters
      Object.entries(filters).forEach(([key, filter]) => {
        if (key === "area" && Array.isArray(filter) && filter.length) {
          result = result.filter((entity) => {
            const areaId =
              entity.area_id || (entity.device_id && devices?.[entity.device_id]?.area_id);
            return areaId && (filter as string[]).includes(areaId);
          });
        } else if (key === "device" && Array.isArray(filter) && filter.length) {
          result = result.filter(
            (entity) => entity.device_id && (filter as string[]).includes(entity.device_id),
          );
        } else if (key === "label" && Array.isArray(filter) && filter.length) {
          result = result.filter((entity) =>
            entity.labels.some((lbl) => (filter as string[]).includes(lbl)),
          );
        } else if (key === "domain" && Array.isArray(filter) && filter.length) {
          result = result.filter((entity) =>
            (filter as string[]).includes(computeDomain(entity.entity_id)),
          );
        }
      });

      if (!alwaysShownEntityId) return result;
      const shown = new Set(result);
      return entities.flatMap((entity) => {
        if (entity.entity_id === alwaysShownEntityId) {
          return [{ ...entity, search_match: search }];
        }
        return shown.has(entity) ? [entity] : [];
      });
    },
  );

  private _getAreaFilterData = memoize(
    (
      entities: EntityRegistryEntry[],
      devices: HomeAssistant["devices"] | undefined,
      areas: HomeAssistant["areas"] | undefined,
    ): AreaFilterItem[] => {
      const areaNames = new Map<string, string>();
      entities.forEach((entity) => {
        const areaId = entity.area_id || (entity.device_id && devices?.[entity.device_id]?.area_id);
        if (areaId) {
          const area = areas?.[areaId];
          if (area) {
            areaNames.set(areaId, area.name);
          }
        }
      });
      return Array.from(areaNames, ([id, name]) => ({ id, name }));
    },
  );

  private _getDeviceFilterData = memoize(
    (
      entities: EntityRegistryEntry[],
      devices: HomeAssistant["devices"] | undefined,
    ): DeviceFilterItem[] => {
      const deviceNames = new Map<string, string>();
      entities.forEach((entity) => {
        if (entity.device_id) {
          const device = devices?.[entity.device_id];
          if (device) {
            deviceNames.set(
              entity.device_id,
              device.name_by_user ?? device.name ?? entity.device_id,
            );
          }
        }
      });
      return Array.from(deviceNames, ([id, name]) => ({ id, name }));
    },
  );

  private _getDomainFilterData = memoize(
    (entities: EntityRegistryEntry[], haLocalize: LocalizeFunc): DomainFilterItem[] => {
      const domains = new Map<string, string>();
      entities.forEach((entity) => {
        const domain = computeDomain(entity.entity_id);
        if (!domains.has(domain)) {
          // HA's localize on purpose: domains without a loaded title fall back to the domain name.
          const domainName = haLocalize(`component.${domain}.title`) || domain;
          domains.set(domain, domainName);
        }
      });
      return Array.from(domains, ([id, name]) => ({ id, name }));
    },
  );

  private _getLabelFilterData = memoize(
    (entities: EntityRegistryEntry[], labels: LabelRegistryEntry[]): LabelFilterItem[] => {
      const labelIds = new Set<string>();
      entities.forEach((entity) => {
        entity.labels.forEach((labelId) => labelIds.add(labelId));
      });
      return Array.from(labelIds, (id) => {
        const label = labels.find((l) => l.label_id === id);
        return { id, name: label?.name ?? id };
      });
    },
  );

  private _getBasicFilterConfig = <
    T extends { id: string; name: string },
  >(): ListFilterConfig<T> => ({
    idField: {
      filterable: false,
      sortable: false,
      mapper: (item) => item.id,
    },
    primaryField: {
      filterable: true,
      sortable: true,
      fieldName: this.knx.localize("ui.common.name"),
      mapper: (item) => item.name,
    },
    secondaryField: {
      filterable: false,
      sortable: false,
      mapper: () => undefined,
    },
    badgeField: {
      filterable: false,
      sortable: false,
      mapper: () => undefined,
    },
  });

  private _getDomainFilterConfig = <
    T extends { id: string; name: string },
  >(): ListFilterConfig<T> => {
    const base = this._getBasicFilterConfig<T>();
    return {
      ...base,
      primaryField: {
        ...base.primaryField,
        iconPathMapper: (item) => getPlatformStyle(item.id as SupportedPlatform).iconPath,
      },
    };
  };

  private _getAreaFilterConfig = <
    T extends { id: string; name: string },
  >(): ListFilterConfig<T> => {
    const base = this._getBasicFilterConfig<T>();
    return {
      ...base,
      primaryField: {
        ...base.primaryField,
        iconMapper: (item) => this._areas?.[item.id]?.icon ?? "mdi:texture-box",
      },
    };
  };

  private _getLabelFilterConfig = <
    T extends { id: string; name: string },
  >(): ListFilterConfig<T> => {
    const base = this._getBasicFilterConfig<T>();
    return {
      ...base,
      primaryField: {
        ...base.primaryField,
        iconMapper: (item) => {
          const label = this._labels.find((l) => l.label_id === item.id);
          return label?.icon ?? "mdi:label";
        },
      },
    };
  };

  private _columns = memoize((_localize, narrow): DataTableColumnContainer<EntityRow> => {
    const iconWidth = "56px";

    return {
      icon: {
        title: "",
        label: this.knx.localize("ui.panel.config.entities.picker.headers.state_icon"),
        minWidth: iconWidth,
        maxWidth: iconWidth,
        filterable: false,
        sortable: false,
        groupable: false,
        type: "icon",
        template: (entry) =>
          entry.disabled
            ? html`<ha-svg-icon
                slot="icon"
                label=${this.knx.localize("ui.panel.config.entities.picker.status.disabled")}
                .path=${mdiInformationOffOutline}
                style="color: var(--disabled-text-color);"
              ></ha-svg-icon>`
            : html`
                <ha-state-icon slot="item-icon" .stateObj=${entry.entityState}></ha-state-icon>
              `,
      },
      friendly_name: {
        showNarrow: true,
        filterable: true,
        sortable: true,
        direction: "asc",
        title: this.knx.localize("ui.common.name"),
        flex: 1,
        extraTemplate: (entry) =>
          entry.label_entries.length
            ? html` <ha-data-table-labels .labels=${entry.label_entries}></ha-data-table-labels> `
            : nothing,
      },
      entity_id: {
        showNarrow: true,
        defaultHidden: narrow,
        filterable: true,
        sortable: true,
        title: this.knx.localize("ui.panel.config.generic.headers.entity_id"),
        flex: 1,
      },
      group_addresses: {
        showNarrow: true,
        title: this.knx.localize("component.knx.config_panel.common.group_addresses"),
        filterable: true,
        sortable: false,
        flex: 1,
        template: (entry) =>
          entry.group_addresses.length
            ? html`<knx-data-table-ga-label
                .groupAddresses=${entry.group_addresses.map((ga, index) => ({
                  address: ga,
                  name: entry.group_address_names[index],
                }))}
              ></knx-data-table-ga-label>`
            : nothing,
      },
      group_address_names: {
        hidden: true,
        title: "Group Address Names",
        filterable: true,
        sortable: false,
      },
      device_name: {
        filterable: true,
        sortable: true,
        title: this.knx.localize("ui.panel.config.entities.picker.headers.device"),
        flex: 1,
      },
      device_id: {
        hidden: true, // for filtering only
        title: "Device ID",
        filterable: true,
      },
      area_name: {
        title: this.knx.localize("ui.panel.config.generic.headers.area"),
        sortable: true,
        filterable: true,
        groupable: true,
        flex: 1,
      },
      domain: {
        title: this.knx.localize("ui.panel.config.generic.headers.domain"),
        sortable: true,
        hidden: true,
        filterable: true,
        groupable: true,
      },
      actions: {
        showNarrow: true,
        title: "",
        label: this.knx.localize("ui.panel.config.generic.headers.actions"),
        type: "overflow-menu",
        minWidth: narrow ? undefined : iconMenuColumnWidth(3),
        template: (entry) => {
          const items: IconOverflowMenuItem[] = [
            {
              path: mdiInformationSlabCircleOutline,
              label: this.knx.localize("ui.dialogs.more_info_control.details"),
              action: () => this._entityMoreInfo(entry),
            },
            {
              path: mdiPencilOutline,
              label: this.knx.localize("ui.common.edit"),
              action: () => this._entityEdit(entry),
            },
            {
              path: mdiDelete,
              label: this.knx.localize("ui.common.delete"),
              action: () => this._entityDelete(entry),
            },
          ];

          return html`<knx-icon-overflow-menu
            shared
            .narrow=${narrow}
            .items=${items}
          ></knx-icon-overflow-menu>`;
        },
      },
      labels: {
        title: "",
        hidden: true,
        filterable: true,
        template: (entry) => entry.label_entries.map((lbl) => lbl.name).join(" "),
      },
      search_match: {
        title: "",
        hidden: true, // for the search of the data table only - see `_alwaysShownEntityId`
        filterable: true,
      },
    };
  });

  private _entityEdit(entry: EntityRow) {
    navigate("/knx/entities/edit/" + entry.entity_id);
  }

  private _entityMoreInfo(entry: EntityRow) {
    fireEvent(mainWindow.document.querySelector("home-assistant")!, "hass-more-info", {
      entityId: entry.entity_id,
    });
  }

  private _entityDelete(entry: EntityRow) {
    showConfirmationDialog(this, {
      text: `${this.knx.localize("ui.common.delete")} ${entry.entity_id}?`,
      confirmText: this.knx.localize("ui.common.delete"),
      destructive: true,
    }).then((confirmed) => {
      if (confirmed) {
        deleteEntity(this._api, entry.entity_id)
          .then(() => {
            logger.debug("entity deleted", entry.entity_id);
            this._entitiesByGroupCtx?.reload();
          })
          .catch((err: any) => {
            showAlertDialog(this, {
              title: "Deletion failed",
              text: err,
            });
          });
      }
    });
  }

  private _getActiveFilterCount(filters: DataTableFiltersValues): number {
    return Object.values(filters).filter((filter) =>
      Array.isArray(filter)
        ? filter.length
        : filter && Object.values(filter).some((val) => (Array.isArray(val) ? val.length : val)),
    ).length;
  }

  protected willUpdate(_changedProps: PropertyValues): void {
    if (!this.hasUpdated) {
      this._restoreFilters();
    }
  }

  private _getActiveFilters = memoize(
    (
      filters: DataTableFiltersValues,
      entities: EntityRegistryEntry[],
      labels: LabelRegistryEntry[],
      devices: HomeAssistant["devices"] | undefined,
      areas: HomeAssistant["areas"] | undefined,
    ): DataTableFiltersValues =>
      dropUnavailableSelections(filters, {
        domain: this._getDomainFilterData(entities, this._haLocalize),
        area: this._getAreaFilterData(entities, devices, areas),
        device: this._getDeviceFilterData(entities, devices),
        label: this._getLabelFilterData(entities, labels),
      }),
  );

  /** The filters without selections the filter pane does not offer. */
  private get _activeFilters(): DataTableFiltersValues {
    return this._getActiveFilters(
      this._filters,
      this._knx_entities,
      this._labels,
      this._devices,
      this._areas,
    );
  }

  /** The rows passed to the data table - without the ones hidden by the filter pane. */
  private _shownRows(): EntityRow[] {
    const computedRows = this._computeRows(
      this._knx_entities,
      this._labels,
      this._getGroupAddressesByEntity(this._entitiesByGroupCtx?.groups),
      this._projectData,
      this._entityStates,
      this._devices,
      this._areas,
      this._haLocalize,
    );
    return this._filterEntities(
      computedRows,
      this._activeFilters,
      this._alwaysShownEntityId,
      this._search,
      this._devices,
    );
  }

  protected render(): TemplateResult {
    if (!this._entitiesByGroupCtx || this._entitiesByGroupCtx.loading) {
      return html`<hass-loading-screen></hass-loading-screen>`;
    }
    if (this._entitiesByGroupCtx.error) {
      return html`<ha-alert alert-type="error">${this._entitiesByGroupCtx.error}</ha-alert>`;
    }
    const filteredEntities = this._shownRows();
    const filters = this._activeFilters;

    return html`
      <hass-tabs-subpage-data-table
        .narrow=${this.narrow}
        .route=${this.route!}
        .tabs=${[entitiesTab]}
        .columns=${this._columns(this._haLocalize, this.narrow)}
        .data=${filteredEntities}
        .hasFab=${true}
        .searchLabel=${this.knx.localize("ui.panel.config.entities.picker.search", {
          number: filteredEntities.length,
        })}
        .filter=${this._search}
        @search-changed=${this._handleSearchChanged}
        .clickable=${false}
        has-filters
        .filters=${this._getActiveFilterCount(filters)}
        @clear-filter=${this._clearFilter}
        .initialGroupColumn=${this._activeGrouping}
        @grouping-changed=${this._handleGroupingChanged}
        .initialSorting=${this._activeSorting}
        @sorting-changed=${this._handleSortingChanged}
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
        @columns-changed=${this._handleColumnsChanged}
      >
        <knx-list-filter
          slot="filter-pane"
          data-filter="domain"
          .data=${this._getDomainFilterData(this._knx_entities, this._haLocalize)}
          .config=${this._getDomainFilterConfig<DomainFilterItem>()}
          .selectedOptions=${filters.domain as string[] | undefined}
          .expanded=${this._expandedFilter === "domain"}
          .narrow=${this.narrow}
          .filterTitle=${this.knx.localize("ui.panel.config.generic.headers.domain")}
          @selection-changed=${this._onFilterSelectionChanged}
          @expanded-changed=${this._onFilterExpandedChanged}
        ></knx-list-filter>
        <knx-list-filter
          slot="filter-pane"
          data-filter="area"
          .data=${this._getAreaFilterData(this._knx_entities, this._devices, this._areas)}
          .config=${this._getAreaFilterConfig<AreaFilterItem>()}
          .selectedOptions=${filters.area as string[] | undefined}
          .expanded=${this._expandedFilter === "area"}
          .narrow=${this.narrow}
          .filterTitle=${this.knx.localize("ui.panel.config.generic.headers.area")}
          @selection-changed=${this._onFilterSelectionChanged}
          @expanded-changed=${this._onFilterExpandedChanged}
        ></knx-list-filter>
        <knx-list-filter
          slot="filter-pane"
          data-filter="device"
          .data=${this._getDeviceFilterData(this._knx_entities, this._devices)}
          .config=${this._getBasicFilterConfig<DeviceFilterItem>()}
          .selectedOptions=${filters.device as string[] | undefined}
          .expanded=${this._expandedFilter === "device"}
          .narrow=${this.narrow}
          .filterTitle=${this.knx.localize("ui.panel.config.entities.picker.headers.device")}
          @selection-changed=${this._onFilterSelectionChanged}
          @expanded-changed=${this._onFilterExpandedChanged}
        ></knx-list-filter>
        <knx-list-filter
          slot="filter-pane"
          data-filter="label"
          .data=${this._getLabelFilterData(this._knx_entities, this._labels)}
          .config=${this._getLabelFilterConfig<LabelFilterItem>()}
          .selectedOptions=${filters.label as string[] | undefined}
          .expanded=${this._expandedFilter === "label"}
          .narrow=${this.narrow}
          .filterTitle=${this.knx.localize("ui.panel.config.labels.caption")}
          @selection-changed=${this._onFilterSelectionChanged}
          @expanded-changed=${this._onFilterExpandedChanged}
        ></knx-list-filter>
        ${
          this.knx.projectInfo
            ? html`<ha-icon-button
                slot="toolbar-icon"
                .label=${this.knx.localize("suggestions_title")}
                .path=${mdiAutoFix}
                @click=${this._entitySuggestions}
              ></ha-icon-button>`
            : nothing
        }
        <ha-button slot="fab" size="l" @click=${this._entityCreate}>
          <ha-svg-icon slot="start" .path=${mdiPlus}></ha-svg-icon>
          ${this.knx.localize("ui.common.add")}
        </ha-button>
      </hass-tabs-subpage-data-table>
      <knx-row-overflow-menu></knx-row-overflow-menu>
    `;
  }

  private _entityCreate() {
    navigate("/knx/entities/create");
  }

  private _entitySuggestions() {
    navigate("/knx/entities/suggestions");
  }

  private _handleGroupingChanged(ev: CustomEvent) {
    this._activeGrouping = ev.detail.value;
  }

  private _handleSortingChanged(ev: CustomEvent) {
    this._activeSorting = ev.detail;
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

  private _onFilterSelectionChanged = (ev: CustomEvent<{ value: string[] }>): void => {
    const target = ev.currentTarget as HTMLElement;
    const key =
      target.getAttribute("data-filter") || (ev.target as HTMLElement).getAttribute("data-filter");
    if (!key) return;
    this._filters = { ...this._activeFilters, [key]: ev.detail.value };
    this._storeFilters();
  };

  private _onFilterExpandedChanged = (ev: CustomEvent<{ expanded: boolean }>): void => {
    const target = ev.currentTarget as HTMLElement;
    const key =
      target.getAttribute("data-filter") || (ev.target as HTMLElement).getAttribute("data-filter");
    if (!key) return;
    if (ev.detail.expanded) {
      this._expandedFilter = key;
    } else if (this._expandedFilter === key) {
      this._expandedFilter = undefined;
    }
  };

  private _clearFilter = () => {
    this._filters = {};
    this._storeFilters();
  };

  private _handleSearchChanged(ev: HASSDomEvent<HASSDomEvents["search-changed"]>) {
    this._search = ev.detail.value;
    this._storeFilters();
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-entities-view": KNXEntitiesView;
  }
}
