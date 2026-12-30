import {
  mdiAlertCircleOutline,
  mdiContentCopy,
  mdiDelete,
  mdiInformationSlabCircleOutline,
  mdiInformationOffOutline,
  mdiPlus,
  mdiPencilOutline,
} from "@mdi/js";
import type { PropertyValues, TemplateResult } from "lit";
import { LitElement, html, nothing } from "lit";
import { consume } from "@ha/common/decorators/consume";
import { consumeEntityStates } from "@ha/common/decorators/consume-context-entry";
import { customElement, property, state } from "lit/decorators";
import { storage } from "@ha/common/decorators/storage";

import type { HassConfig, HassEntityState } from "home-assistant-js-websocket";
import memoize from "memoize-one";

import "@ha/layouts/hass-loading-screen";
import "@ha/layouts/hass-tabs-subpage-data-table";
import "@ha/components/ha-button";
import "@ha/components/ha-icon";
import "@ha/components/ha-state-icon";
import "@ha/components/ha-svg-icon";
import "@ha/components/ha-tooltip";
import { mainWindow } from "@ha/common/dom/get_main_window";
import { fireEvent } from "@ha/common/dom/fire_event";
import { navigate } from "@ha/common/navigate";
import type { HASSDomEvent } from "@ha/common/dom/fire_event";
import { computeDomain } from "@ha/common/entity/compute_domain";
import type {
  DataTableColumnContainer,
  SortingChangedEvent,
} from "@ha/components/data-table/ha-data-table";
import { apiContext, areasContext, configContext, devicesContext } from "@ha/data/context";
import type { DataTableFiltersValues } from "@ha/data/data_table_filters";
import type { EntityRegistryEntry } from "@ha/data/entity/entity_registry";
import { showAlertDialog, showConfirmationDialog } from "@ha/dialogs/generic/show-dialog-box";
import type { HomeAssistant, HomeAssistantApi, Route } from "@ha/types";
import "../components/knx-row-overflow-menu";
import { iconMenuColumnWidth } from "../components/knx-icon-overflow-menu";
import type { IconOverflowMenuItem } from "../components/knx-icon-overflow-menu";
import { EntityRegistryEntriesController } from "../data/entity-registry-entries-controller";
import type { EntityRegistryEntries } from "../data/entity-registry-entries-controller";
import { isMissingEntity } from "../utils/missing-entity";
import { navigateToError } from "../utils/navigation";

import "../components/data-table/knx-data-table-ga-label";
import "../components/data-table/filter/knx-list-filter";

import { knxProjectContext } from "../data/knx-project-context";
import { createUiExposeGroups } from "../data/exposes-by-group";
import { exposeGroupsContext } from "../data/knx-expose-groups-context";
import type { ExposeGroupsContextValue } from "../data/knx-expose-groups-context";
import { deleteExpose } from "../services/websocket.service";
import type { KNXProject } from "../types/websocket";
import type { Config as ListFilterConfig } from "../components/data-table/filter/knx-list-filter";
import { getPlatformStyle } from "../utils/common";
import { dropUnavailableSelections } from "../utils/list-filters";
import { getListSearch, setListSearch } from "../utils/list-search";
import type { SupportedPlatform } from "../types/entity_data";
import { exposeTab } from "../knx-router";
import { KNXLogger } from "../tools/knx-logger";
import { consumeKnxLocalize } from "../localize/consume-knx-localize";
import type { KnxLocalizeFunc } from "../localize/localize";

const logger = new KNXLogger("knx-expose-view");

/**
 * An exposed entity we cannot look up: an expose outlives the entity it was created for,
 * so the entity may have been deleted since, leaving nothing but the id it was exposed
 * under. Extending Partial<EntityRegistryEntry> rather than declaring entity_id alone is
 * what lets the union below be read without narrowing at every property.
 */
interface UnknownEntity extends Partial<EntityRegistryEntry> {
  entity_id: string;
}

const NO_ENTITIES: string[] = [];

/** An exposed entity: its registry entry when we have one, the bare id when we do not. */
type ExposedEntity = EntityRegistryEntry | UnknownEntity;

export type EntityRow = ExposedEntity & {
  entityState?: HassEntityState;
  friendly_name: string;
  device_name: string;
  area_name: string;
  disabled: boolean;
  missing: boolean;
  domain: string;
  group_addresses: string[];
  group_address_names: (string | undefined)[];
};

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

@customElement("knx-expose-view")
export class KNXExposeView extends LitElement {
  @consume({ context: apiContext, subscribe: true })
  private _api!: HomeAssistantApi;

  /**
   * Also the key for memoized localized content: it is replaced when the language changes
   * and when the translations of a new language have been loaded.
   */
  @state()
  @consumeKnxLocalize()
  private localize!: KnxLocalizeFunc;

  @property({ type: Boolean, reflect: true }) public narrow!: boolean;

  @property({ type: Object }) public route?: Route;

  @state()
  @consume({ context: configContext, subscribe: true, transform: ({ config }) => config.state })
  private _configState!: HassConfig["state"];

  @state()
  @consume({ context: exposeGroupsContext, subscribe: true })
  private _exposeGroupsCtx: ExposeGroupsContextValue | null = null;

  @state()
  @consume({ context: knxProjectContext, subscribe: true })
  private _projectData: KNXProject | null = null;

  // Registries the rows and filters are built from; undefined until the contexts answer.
  @state()
  @consume({ context: devicesContext, subscribe: true })
  private _devices?: HomeAssistant["devices"];

  @state()
  @consume({ context: areasContext, subscribe: true })
  private _areas?: HomeAssistant["areas"];

  private _getUiExposeEntityIds = memoize((uiExposeGroups: Record<string, string[]>): string[] =>
    Object.keys(uiExposeGroups),
  );

  // YAML exposes can not be edited here - list UI exposes only
  private get _uiExposeEntityIds(): string[] {
    const groups = this._exposeGroupsCtx?.groups;
    return groups ? this._getUiExposeEntityIds(createUiExposeGroups(groups)) : NO_ENTITIES;
  }

  /** Registry entries of the exposed entities; an entity is not included until loaded. */
  private _registryEntries = new EntityRegistryEntriesController(
    this,
    () => this._uiExposeEntityIds,
  );

  private _getExposes = memoize(
    (entityIds: string[], registryEntries: EntityRegistryEntries): ExposedEntity[] =>
      entityIds.map(
        (entityId) =>
          registryEntries[entityId] ??
          // exposed, but not or no longer in the registry
          ({ entity_id: entityId } as UnknownEntity),
      ),
  );

  private get _exposes(): ExposedEntity[] {
    return this._getExposes(this._uiExposeEntityIds, this._registryEntries.entries);
  }

  @storage({
    storage: "sessionStorage",
    key: "knx-expose-view-table-filters",
    state: true,
    subscribe: false,
  })
  private _filters: DataTableFiltersValues = {};

  @state() private _search = getListSearch("expose");

  @state() private _expandedFilter?: string;

  @storage({ key: "knx-expose-view-table-grouping", state: false, subscribe: false })
  private _activeGrouping = "domain"; // default grouping by domain

  @storage({ key: "knx-expose-view-table-sort", state: false, subscribe: false })
  private _activeSorting?: SortingChangedEvent;

  @storage({
    key: "knx-expose-view-columns",
    state: false,
    subscribe: false,
  })
  private _storedColumns?: {
    wide?: { columnOrder?: string[]; hiddenColumns?: string[] };
    narrow?: { columnOrder?: string[]; hiddenColumns?: string[] };
  };

  private _getEntityIds = memoize((entries: ExposedEntity[]): string[] =>
    entries.map((entry) => entry.entity_id),
  );

  // protected: only read through the `entityIdPath` below
  protected get _exposedEntityIds(): string[] {
    return this._getEntityIds(this._exposes);
  }

  // The states of the listed entities; only replaced when one of them changes, so the rows
  // (and with them the data table) are rebuilt on relevant state updates only.
  // null while the states are loading.
  @state()
  @consumeEntityStates({ entityIdPath: ["_exposedEntityIds"] })
  private _entityStates?: Record<string, HassEntityState> | null;

  private _computeRows = memoize(
    (
      entries: ExposedEntity[],
      projectData: KNXProject | null,
      entityStates: Record<string, HassEntityState> | null | undefined,
      uiExposeGroups: Record<string, string[]>,
      registryEntries: EntityRegistryEntries,
      coreState: HassConfig["state"],
      devices: HomeAssistant["devices"] | undefined,
      areas: HomeAssistant["areas"] | undefined,
      localize: KnxLocalizeFunc,
    ): EntityRow[] =>
      entries.map((entry) => {
        const groupAddresses = uiExposeGroups[entry.entity_id] ?? [];
        const entityState: HassEntityState | undefined = entityStates?.[entry.entity_id]; // undefined for disabled entities
        const device = entry.device_id ? devices?.[entry.device_id] : undefined;
        const areaId = entry.area_id ?? device?.area_id;
        const area = areaId ? areas?.[areaId] : undefined;
        const domain = computeDomain(entry.entity_id);
        // optional on purpose: domains without a loaded title fall back to the domain name.
        const domainName = localize.optional(`component.${domain}.title`) || domain;
        return {
          ...entry,
          entityState,
          friendly_name:
            entityState?.attributes.friendly_name ??
            entry.name ??
            entry.original_name ??
            entry.entity_id,
          device_name: device?.name_by_user ?? device?.name ?? "",
          area_name: area?.name ?? "",
          disabled: !!entry.disabled_by,
          missing: isMissingEntity(
            entityStates ? entityState : null,
            registryEntries[entry.entity_id],
            coreState,
          ),
          domain: domainName,
          group_addresses: groupAddresses,
          // matched by index with group_addresses
          group_address_names: groupAddresses.map((ga) => projectData?.group_addresses[ga]?.name),
        };
      }),
  );

  private _filterEntities = memoize(
    (
      entities: EntityRow[],
      filters: DataTableFiltersValues,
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
        } else if (key === "domain" && Array.isArray(filter) && filter.length) {
          result = result.filter((entity) =>
            (filter as string[]).includes(computeDomain(entity.entity_id)),
          );
        }
      });

      return result;
    },
  );

  private _getAreaFilterData = memoize(
    (
      entities: ExposedEntity[],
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
      entities: ExposedEntity[],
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
    (entities: ExposedEntity[], localize: KnxLocalizeFunc): DomainFilterItem[] => {
      const domains = new Map<string, string>();
      entities.forEach((entity) => {
        const domain = computeDomain(entity.entity_id);
        if (!domains.has(domain)) {
          // optional on purpose: domains without a loaded title fall back to the domain name.
          const domainName = localize.optional(`component.${domain}.title`) || domain;
          domains.set(domain, domainName);
        }
      });
      return Array.from(domains, ([id, name]) => ({ id, name }));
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
      fieldName: this.localize("ui.common.name"),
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

  private _columns = memoize((_localize, narrow): DataTableColumnContainer<EntityRow> => {
    const iconWidth = "56px";

    return {
      icon: {
        title: "",
        label: this.localize("ui.panel.config.entities.picker.headers.state_icon"),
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
                label="Disabled entity"
                .path=${mdiInformationOffOutline}
                style="color: var(--disabled-text-color);"
              ></ha-svg-icon>`
            : entry.missing
              ? this._renderMissingIcon(entry)
              : html`
                  <ha-state-icon slot="item-icon" .stateObj=${entry.entityState}></ha-state-icon>
                `,
      },
      friendly_name: {
        showNarrow: true,
        filterable: true,
        sortable: true,
        direction: "asc",
        title: this.localize("ui.common.name"),
        flex: 1,
        // the icon column is not shown on narrow screens
        template: (entry) =>
          narrow && entry.missing
            ? html`${this._renderMissingIcon(entry)} ${entry.friendly_name}`
            : html`${entry.friendly_name}`,
      },
      entity_id: {
        showNarrow: true,
        defaultHidden: narrow,
        filterable: true,
        sortable: true,
        title: this.localize("ui.panel.config.generic.headers.entity_id"),
        flex: 1,
      },
      device_name: {
        defaultHidden: true,
        filterable: true,
        sortable: true,
        title: this.localize("ui.panel.config.entities.picker.headers.device"),
        flex: 1,
      },
      area_name: {
        defaultHidden: true,
        title: this.localize("ui.panel.config.generic.headers.area"),
        sortable: true,
        filterable: true,
        groupable: true,
        flex: 1,
      },
      domain: {
        title: this.localize("ui.panel.config.generic.headers.domain"),
        sortable: true,
        hidden: true,
        filterable: true,
        groupable: true,
      },
      group_addresses: {
        showNarrow: true,
        title: this.localize("component.knx.config_panel.common.group_addresses"),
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
      actions: {
        showNarrow: true,
        title: "",
        label: this.localize("ui.panel.config.generic.headers.actions"),
        type: "overflow-menu",
        minWidth: narrow ? undefined : iconMenuColumnWidth(4),
        template: (entry) => {
          const items: IconOverflowMenuItem[] = [
            {
              path: mdiInformationSlabCircleOutline,
              label: this.localize("ui.dialogs.more_info_control.details"),
              disabled: entry.missing,
              action: () => this._entityMoreInfo(entry),
            },
            {
              path: mdiContentCopy,
              label: this.localize("ui.common.copy"),
              action: () => {
                const url = new URL(mainWindow.location.href);
                url.pathname = `/knx/expose/create`;
                url.searchParams.set("copy", entry.entity_id);
                navigate(url.pathname + url.search);
              },
            },
            {
              path: mdiPencilOutline,
              label: this.localize("ui.common.edit"),
              action: () => this._exposeEdit(entry),
            },
            {
              path: mdiDelete,
              label: this.localize("ui.common.delete"),
              action: () => this._exposeDelete(entry),
            },
          ];

          return html`<knx-icon-overflow-menu
            shared
            .items=${items}
            .narrow=${this.narrow}
          ></knx-icon-overflow-menu>`;
        },
      },
    };
  });

  private _renderMissingIcon(entry: EntityRow): TemplateResult {
    const id = `missing-${entry.entity_id}`;
    return html`<ha-svg-icon
        id=${id}
        tabindex="0"
        role="img"
        aria-label=${this.localize("expose_entity_missing_title")}
        .path=${mdiAlertCircleOutline}
        style="color: var(--warning-color);"
      ></ha-svg-icon>
      <ha-tooltip .for=${id} placement="right"
        >${this.localize("expose_entity_missing_description")}</ha-tooltip
      >`;
  }

  private _exposeEdit(entry: EntityRow) {
    navigate("/knx/expose/edit/" + entry.entity_id);
  }

  private _entityMoreInfo(entry: EntityRow) {
    fireEvent(mainWindow.document.querySelector("home-assistant")!, "hass-more-info", {
      entityId: entry.entity_id,
    });
  }

  private _exposeDelete(entry: EntityRow) {
    showConfirmationDialog(this, {
      text: `${this.localize("ui.common.delete")} ${entry.entity_id}?`,
      confirmText: this.localize("ui.common.delete"),
      destructive: true,
    }).then((confirmed) => {
      if (confirmed) {
        deleteExpose(this._api, entry.entity_id)
          .then(() => {
            logger.debug("expose deleted", entry.entity_id);
            this._exposeGroupsCtx?.reload();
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

  private _getActiveFilters = memoize(
    (
      filters: DataTableFiltersValues,
      entities: ExposedEntity[],
      devices: HomeAssistant["devices"] | undefined,
      areas: HomeAssistant["areas"] | undefined,
    ): DataTableFiltersValues =>
      dropUnavailableSelections(filters, {
        domain: this._getDomainFilterData(entities, this.localize),
        area: this._getAreaFilterData(entities, devices, areas),
        device: this._getDeviceFilterData(entities, devices),
      }),
  );

  /** The filters without selections the filter pane does not offer. */
  private get _activeFilters(): DataTableFiltersValues {
    return this._getActiveFilters(this._filters, this._exposes, this._devices, this._areas);
  }

  protected willUpdate(_changedProperties: PropertyValues): void {
    if (_changedProperties.has("_exposeGroupsCtx") && this._exposeGroupsCtx?.error) {
      navigateToError(this._exposeGroupsCtx.error);
    }
  }

  protected render(): TemplateResult | typeof nothing {
    if (!this._exposeGroupsCtx || this._exposeGroupsCtx.loading) {
      return html`<hass-loading-screen></hass-loading-screen>`;
    }
    const computedRows = this._computeRows(
      this._exposes,
      this._projectData,
      this._entityStates,
      createUiExposeGroups(this._exposeGroupsCtx.groups),
      this._registryEntries.entries,
      this._configState,
      this._devices,
      this._areas,
      this.localize,
    );
    const filters = this._activeFilters;
    const filteredEntities = this._filterEntities(computedRows, filters, this._devices);

    // Keyed by entity_id: rows for deleted entities have no registry `id`, and an unkeyed
    // row gets its DOM replaced (closing an open menu) whenever the rows are rebuilt.
    return html`
      <hass-tabs-subpage-data-table
        .backPath=${"/knx"}
        .narrow=${this.narrow}
        .route=${this.route!}
        .tabs=${[exposeTab]}
        .columns=${this._columns(this.localize, this.narrow)}
        .data=${filteredEntities}
        .id=${"entity_id"}
        .hasFab=${true}
        .searchLabel=${this.localize("ui.panel.config.entities.picker.search", {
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
          .data=${this._getDomainFilterData(this._exposes, this.localize)}
          .config=${this._getDomainFilterConfig<DomainFilterItem>()}
          .selectedOptions=${filters.domain as string[] | undefined}
          .expanded=${this._expandedFilter === "domain"}
          .narrow=${this.narrow}
          .filterTitle=${this.localize("ui.panel.config.generic.headers.domain")}
          @selection-changed=${this._onFilterSelectionChanged}
          @expanded-changed=${this._onFilterExpandedChanged}
        ></knx-list-filter>
        <knx-list-filter
          slot="filter-pane"
          data-filter="area"
          .data=${this._getAreaFilterData(this._exposes, this._devices, this._areas)}
          .config=${this._getAreaFilterConfig<AreaFilterItem>()}
          .selectedOptions=${filters.area as string[] | undefined}
          .expanded=${this._expandedFilter === "area"}
          .narrow=${this.narrow}
          .filterTitle=${this.localize("ui.panel.config.generic.headers.area")}
          @selection-changed=${this._onFilterSelectionChanged}
          @expanded-changed=${this._onFilterExpandedChanged}
        ></knx-list-filter>
        <knx-list-filter
          slot="filter-pane"
          data-filter="device"
          .data=${this._getDeviceFilterData(this._exposes, this._devices)}
          .config=${this._getBasicFilterConfig<DeviceFilterItem>()}
          .selectedOptions=${filters.device as string[] | undefined}
          .expanded=${this._expandedFilter === "device"}
          .narrow=${this.narrow}
          .filterTitle=${this.localize("ui.panel.config.entities.picker.headers.device")}
          @selection-changed=${this._onFilterSelectionChanged}
          @expanded-changed=${this._onFilterExpandedChanged}
        ></knx-list-filter>
        <ha-button slot="fab" size="l" @click=${this._exposeCreate}>
          <ha-svg-icon slot="start" .path=${mdiPlus}></ha-svg-icon>
          ${this.localize("ui.common.add")}
        </ha-button>
      </hass-tabs-subpage-data-table>
      <knx-row-overflow-menu></knx-row-overflow-menu>
    `;
  }

  private _exposeCreate() {
    navigate("/knx/expose/create");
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
  };

  private _handleSearchChanged(ev: HASSDomEvent<HASSDomEvents["search-changed"]>) {
    this._search = ev.detail.value;
    setListSearch("expose", ev.detail.value);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-expose-view": KNXExposeView;
  }
}
