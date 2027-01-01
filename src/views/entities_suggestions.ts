import {
  mdiAlertCircle,
  mdiCheckboxMultipleBlankOutline,
  mdiCheckboxMultipleMarkedOutline,
  mdiCheckCircle,
  mdiInformationOutline,
  mdiOpenInNew,
  mdiPlus,
} from "@mdi/js";
import type { TemplateResult } from "lit";
import { LitElement, html, css, nothing } from "lit";
import { customElement, property, query, state } from "lit/decorators";
import { consume } from "@ha/common/decorators/consume";
import { Task } from "@lit/task";
import { repeat } from "lit/directives/repeat";
import type { HassEntityState } from "home-assistant-js-websocket";
import memoize from "memoize-one";

import "@ha/layouts/hass-loading-screen";
import "@ha/components/ha-alert";
import "@ha/components/ha-button";
import "@ha/components/ha-card";
import "@ha/components/ha-checkbox";
import "@ha/components/ha-icon-button";
import "@ha/components/ha-label";
import "@ha/components/ha-select";
import type { HaSelectOption, HaSelectSelectEvent } from "@ha/components/ha-select";
import "@ha/components/ha-spinner";
import "@ha/components/ha-svg-icon";
import "@ha/components/ha-tooltip";
import type { HaTooltip } from "@ha/components/ha-tooltip";
import "@ha/components/input/ha-input";
import { consumeEntityStates } from "@ha/common/decorators/consume-context-entry";
import { navigate } from "@ha/common/navigate";
import type { HASSDomEvent } from "@ha/common/dom/fire_event";
import { apiContext, areasContext } from "@ha/data/context";
import type { HomeAssistant, HomeAssistantApi, Route } from "@ha/types";

import "../components/knx-area-picker";
import "../components/knx-sticky-expansion-panel";
import "../components/data-table/filter/knx-list-filter";
import "../layouts/knx-tabs-subpage-data";
import {
  createEntity,
  getEntitySuggestions,
  getSuggestedAreas,
  validateEntity,
} from "services/websocket.service";
import type { EntityData, RegistryAreaOption, SupportedPlatform } from "types/entity_data";
import type {
  Config as ListFilterConfig,
  ExpandedChangedEvent as ListFilterExpandedChangedEvent,
  SelectionChangedEvent as ListFilterSelectionChangedEvent,
} from "../components/data-table/filter/knx-list-filter";

import { showKnxProjectUploadDialog } from "../dialogs/show-knx-project-upload-dialog";
import {
  entitiesByGroupContext,
  type EntitiesByGroupContextValue,
} from "../data/knx-entities-by-group-context";
import { knxProjectContext } from "../data/knx-project-context";
import type { LocalKnxKey, KnxLocalizeFunc } from "../localize/localize";
import { getPlatformStyle } from "../utils/common";
import { exitFlow } from "../utils/navigation";
import {
  activeSuggestionFilterCount,
  EMPTY_SUGGESTION_FILTER,
  FUNCTIONAL_BLOCK_NAMES,
  matchesSuggestionFilter,
  projectReimportSuggested,
  projectSpaceIndex,
  suggestionFacets,
  suggestionFilterCounts,
  suggestionProviders,
  suggestionsByProvider,
  type ProviderSuggestions,
  type SuggestionFacets,
  type SuggestionFilter,
  type SuggestionGroup,
  type SuggestionProviderInfo,
} from "../utils/entity-suggestions";
import { KNXLogger } from "../tools/knx-logger";
import type { KNX } from "../types/knx";
import type { EntitySuggestion, EntitySuggestionsResult, KNXProject } from "../types/websocket";
import { consumeKnxLocalize } from "../localize/consume-knx-localize";

const logger = new KNXLogger("knx-entities-suggestions");

// providers not listed here are shown by their id
const PROVIDER_TEXTS: Record<string, { name: LocalKnxKey; description: LocalKnxKey }> = {
  fb: {
    name: "suggestions_provider_fb_name",
    description: "suggestions_provider_fb_description",
  },
  // added by https://github.com/home-assistant/core/pull/192342 - backends without it don't report it
  fn: {
    name: "suggestions_provider_fn_name",
    description: "suggestions_provider_fn_description",
  },
  cfg: {
    name: "suggestions_provider_cfg_name",
    description: "suggestions_provider_cfg_description",
  },
};

// providers grouping by something else than a device: its id is no individual
// address but an internal identifier (`fn`: the space of a function) - not shown
const PROVIDER_GROUPS: Record<string, { selectAll: LocalKnxKey }> = {
  fn: { selectAll: "suggestions_select_all_space" },
};

// function types of the ETS master data - others are shown by their id
const FUNCTION_TYPE_NAMES: Record<string, LocalKnxKey> = {
  "FT-1": "suggestions_function_type_ft_1",
  "FT-2": "suggestions_function_type_ft_2",
  "FT-3": "suggestions_function_type_ft_3",
  "FT-4": "suggestions_function_type_ft_4",
  "FT-5": "suggestions_function_type_ft_5",
  "FT-6": "suggestions_function_type_ft_6",
  "FT-7": "suggestions_function_type_ft_7",
  "FT-8": "suggestions_function_type_ft_8",
  "FT-9": "suggestions_function_type_ft_9",
  "FT-10": "suggestions_function_type_ft_10",
};

type FilterKey = keyof SuggestionFilter;

interface FilterOption {
  id: string;
  name: string;
  secondary?: string;
  // number of suggestions
  count: number;
}

/** A tooltip moved to the group address chip it is shown for. */
interface GaTooltipSlot {
  tooltip: () => HaTooltip | undefined;
  chip?: HTMLElement;
  // hiding has to finish before the tooltip can be shown again
  hiding?: Promise<void>;
}

interface RowState {
  selected: boolean;
  name: string;
  platform: SupportedPlatform;
  status: "idle" | "creating" | "created" | "error";
  errorMessage?: string;
  // the area picked - undefined: the suggested one, null: none
  area?: RegistryAreaOption | null;
}

/** The entities a suggestion copies its configuration from, by platform. */
const templateEntityIdsByPlatform = (suggestion: EntitySuggestion): Record<string, unknown> => {
  const entityIds = suggestion.metadata.template_entity_ids;
  return typeof entityIds === "object" && entityIds !== null
    ? (entityIds as Record<string, unknown>)
    : {};
};

@customElement("knx-entities-suggestions")
export class KNXEntitiesSuggestions extends LitElement {
  @consume({ context: apiContext, subscribe: true })
  private _api!: HomeAssistantApi;

  @property({ attribute: false }) public knx!: KNX;

  /**
   * Also the key for memoized localized content: it is replaced when the language changes
   * and when the translations of a new language have been loaded.
   */
  @state()
  @consumeKnxLocalize()
  private localize!: KnxLocalizeFunc;

  @property({ type: Object }) public route?: Route;

  @property({ type: Boolean, reflect: true }) public narrow!: boolean;

  @property({ type: String, attribute: "back-path" }) public backPath?: string;

  @consume({ context: entitiesByGroupContext, subscribe: false })
  private _entitiesByGroupCtx?: EntitiesByGroupContextValue | null;

  // undefined until the context answers
  @state()
  @consume({ context: areasContext, subscribe: true })
  private _areas?: HomeAssistant["areas"];

  @state() private _rowStates: Record<string, RowState> = {};

  @state() private _creating = false;

  // device and building structure details the suggestions are filtered by
  @state()
  @consume({ context: knxProjectContext, subscribe: true })
  private _projectData: KNXProject | null = null;

  @state() private _filter: SuggestionFilter = EMPTY_SUGGESTION_FILTER;

  @state() private _showFilters = false;

  // notes about the sources and the parser version - hidden once a filter is set,
  // from then on only the user brings them back
  @state() private _showInfo = true;

  // one tooltip shared by all group address chips - it is moved to the active chip
  @query(".ga-tooltip") private _gaTooltip?: HaTooltip;

  // a second one for a chip hovered while the tooltip is pinned
  @query(".ga-hover-tooltip") private _gaHoverTooltip?: HaTooltip;

  private _gaTooltipSlot: GaTooltipSlot = { tooltip: () => this._gaTooltip };

  private _gaHoverTooltipSlot: GaTooltipSlot = { tooltip: () => this._gaHoverTooltip };

  // a click or tap on a chip keeps its tooltip - until a click or tap elsewhere
  private _gaTooltipPinned = false;

  // only one filter is expanded at a time
  @state() private _expandedFilter: FilterKey | null = "platform";

  private _suggestionsTask = new Task(this, {
    // generated anew when another project file was imported
    args: () => [this.knx.projectInfo] as const,
    task: () => getEntitySuggestions(this._api),
  });

  private _getTemplateEntityIds = memoize(
    (suggestions: EntitySuggestion[] | undefined): string[] => [
      ...new Set(
        (suggestions ?? []).flatMap((suggestion) =>
          Object.values(templateEntityIdsByPlatform(suggestion)).filter(
            (entityId): entityId is string => typeof entityId === "string",
          ),
        ),
      ),
    ],
  );

  // protected: only read through the `entityIdPath` below
  protected get _templateEntityIds(): string[] {
    return this._getTemplateEntityIds(this._suggestionsTask.value?.suggestions);
  }

  // the entities named as the template of a suggestion
  @state()
  @consumeEntityStates({ entityIdPath: ["_templateEntityIds"] })
  private _templateEntityStates?: Record<string, HassEntityState> | null;

  // areas of the building structure for the area pickers - undefined if the backend has none
  private _projectAreasTask = new Task(this, {
    args: () => [this.knx.projectInfo] as const,
    task: () =>
      getSuggestedAreas(this._api).catch((err) => {
        logger.debug("no suggested areas", err);
        return undefined;
      }),
  });

  /** Suggestions by id - to look up the ones a suggestion overlaps with. */
  private _suggestionsById = memoize(
    (suggestions: EntitySuggestion[]): Map<string, EntitySuggestion> =>
      new Map(suggestions.map((suggestion) => [suggestion.id, suggestion])),
  );

  /**
   * Ids of the suggestions selected initially: the ones without existing entities and
   * overlapping none taken before - in the order of the result, which puts the preferred first.
   * Overlaps are not transitive, so each one is checked against the ones taken so far.
   */
  private _initiallySelected = memoize((suggestions: EntitySuggestion[]): Set<string> => {
    // taken: selected, or covered by an existing entity
    const taken = new Set<string>();
    const selected = new Set<string>();
    suggestions.forEach((suggestion) => {
      if (suggestion.existing_entity_ids.length) {
        taken.add(suggestion.id);
      } else if (!suggestion.overlapping_suggestion_ids?.some((id) => taken.has(id))) {
        taken.add(suggestion.id);
        selected.add(suggestion.id);
      }
    });
    return selected;
  });

  /**
   * The building function a configured channel takes its name and area from:
   * the first overlapping `fn` suggestion. Key: id of the `cfg` suggestion.
   */
  private _nameSources = memoize(
    (suggestions: EntitySuggestion[]): Map<string, EntitySuggestion> => {
      const byId = this._suggestionsById(suggestions);
      const sources = new Map<string, EntitySuggestion>();
      suggestions.forEach((suggestion) => {
        // the area of a configured channel is the location of its device, not a planned room
        if (suggestion.source !== "cfg") return;
        const source = suggestion.overlapping_suggestion_ids
          ?.map((id) => byId.get(id))
          .find((other) => other?.source === "fn");
        if (source) sources.set(suggestion.id, source);
      });
      return sources;
    },
  );

  /** The suggestion the name and area of a row are prefilled from - mostly itself. */
  private _nameSource(suggestion: EntitySuggestion): EntitySuggestion {
    return (
      this._nameSources(this._suggestionsTask.value?.suggestions ?? []).get(suggestion.id) ??
      suggestion
    );
  }

  /** The state of a row as the user left it - whatever is filtered. */
  private _storedRowState(suggestion: EntitySuggestion): RowState {
    return (
      this._rowStates[suggestion.id] ?? {
        selected: this._initiallySelected(this._suggestionsTask.value?.suggestions ?? []).has(
          suggestion.id,
        ),
        name: this._nameSource(suggestion).suggested_name,
        platform: suggestion.platform_options[0],
        status: "idle",
      }
    );
  }

  /** The state of a row as shown - its platform is one the platform filter includes. */
  private _rowState(suggestion: EntitySuggestion): RowState {
    const rowState = this._storedRowState(suggestion);
    const platforms = this._offeredPlatforms(suggestion);
    if (rowState.status === "created" || platforms.includes(rowState.platform)) return rowState;
    return { ...rowState, platform: platforms[0] };
  }

  /** The platforms of a suggestion to choose from - a platform filter disables the others. */
  private _offeredPlatforms(suggestion: EntitySuggestion): SupportedPlatform[] {
    const filter = this._filter.platform;
    if (!filter.length) return suggestion.platform_options;
    const platforms = suggestion.platform_options.filter((platform) => filter.includes(platform));
    return platforms.length ? platforms : suggestion.platform_options;
  }

  /** What every suggestion can be filtered by - key: suggestion id. */
  private _facets = memoize(
    (
      suggestions: EntitySuggestion[],
      project: KNXProject | null,
    ): Map<string, SuggestionFacets> => {
      const spaceIndex = projectSpaceIndex(project?.locations);
      return new Map(
        suggestions.map((suggestion) => [
          suggestion.id,
          suggestionFacets(suggestion, project, spaceIndex),
        ]),
      );
    },
  );

  private _filtered = memoize(
    (
      suggestions: EntitySuggestion[],
      project: KNXProject | null,
      filter: SuggestionFilter,
    ): EntitySuggestion[] => {
      const facets = this._facets(suggestions, project);
      return suggestions.filter((suggestion) =>
        matchesSuggestionFilter(facets.get(suggestion.id)!, filter),
      );
    },
  );

  /** Suggestions matching the filters. */
  private _visibleSuggestions(): EntitySuggestion[] {
    const suggestions = this._suggestionsTask.value?.suggestions;
    if (!suggestions) return [];
    return this._filtered(suggestions, this._projectData, this._filter);
  }

  /** Shown suggestions not created yet - the ones there are to select. */
  private _selectableSuggestions(): EntitySuggestion[] {
    return this._visibleSuggestions().filter(
      (suggestion) => this._rowState(suggestion).status !== "created",
    );
  }

  private _updateRowState(suggestion: EntitySuggestion, update: Partial<RowState>) {
    this._rowStates = {
      ...this._rowStates,
      [suggestion.id]: { ...this._storedRowState(suggestion), ...update },
    };
  }

  protected render(): TemplateResult {
    const hasSuggestions = !!this._suggestionsTask.value?.suggestions.length;
    return html`
      <knx-tabs-subpage-data
        .narrow=${this.narrow!}
        .route=${this.route!}
        .backPath=${this.backPath}
        .backCallback=${this._exitSuggestions}
        .hasFilters=${hasSuggestions}
        .filters=${activeSuggestionFilterCount(this._filter)}
        .showFilters=${this._showFilters}
        .resultCount=${this._visibleSuggestions().length}
        @show-filters-changed=${this._showFiltersChanged}
        @clear-filter=${this._clearFilters}
      >
        <span slot="header" class="header">
          ${this.localize("suggestions_title")}
          <ha-label dense class="beta">${this.localize("suggestions_beta")}</ha-label>
        </span>
        ${
          hasSuggestions
            ? html`<ha-icon-button
                  slot="toolbar-icon"
                  class="info-toggle"
                  .path=${mdiInformationOutline}
                  .label=${this.localize(
                    this._showInfo ? "suggestions_hide_info" : "suggestions_show_info",
                  )}
                  aria-pressed=${this._showInfo ? "true" : "false"}
                  @click=${this._toggleInfo}
                ></ha-icon-button>
                ${this._renderSelectionActions()}
                <div slot="filter-pane">${this._renderFilters()}</div>`
            : nothing
        }
        <div class="scroller">
          <div class="content">
            ${this._suggestionsTask.render({
              initial: () => html`<hass-loading-screen no-toolbar></hass-loading-screen>`,
              pending: () => html`<hass-loading-screen no-toolbar></hass-loading-screen>`,
              error: (err) => this._renderInfo(`${err}`),
              complete: (result) => this._renderResult(result),
            })}
          </div>
        </div>
      </knx-tabs-subpage-data>
    `;
  }

  /** Toolbar actions selecting or deselecting every shown suggestion at once. */
  private _renderSelectionActions(): TemplateResult {
    // suggestions that are filtered out are left as they are
    const selectable = this._selectableSuggestions();
    const selectedCount = selectable.filter(
      (suggestion) => this._rowState(suggestion).selected,
    ).length;
    const hiddenCount =
      (this._suggestionsTask.value?.suggestions.length ?? 0) - this._visibleSuggestions().length;
    return html`
      <div slot="toolbar-trailing" class="toolbar-actions">
        ${
          hiddenCount
            ? html`<span class="hidden-count">
                ${this.localize("ui.components.data-table.hidden", { number: hiddenCount })}
              </span>`
            : nothing
        }
        <ha-icon-button
          data-action="select-all"
          .path=${mdiCheckboxMultipleMarkedOutline}
          .label=${this.localize("ui.components.subpage-data-table.select_all")}
          .disabled=${this._creating || selectedCount === selectable.length}
          @click=${this._selectAllClicked}
        ></ha-icon-button>
        <ha-icon-button
          data-action="deselect-all"
          .path=${mdiCheckboxMultipleBlankOutline}
          .label=${this.localize("ui.components.media-browser.file_management.deselect_all")}
          .disabled=${this._creating || !selectedCount}
          @click=${this._deselectAllClicked}
        ></ha-icon-button>
      </div>
    `;
  }

  private _filterConfig = memoize((_localize: unknown): ListFilterConfig<FilterOption> => ({
    idField: {
      filterable: false,
      sortable: false,
      mapper: (item: FilterOption) => item.id,
    },
    primaryField: {
      fieldName: this.localize("ui.common.name"),
      filterable: true,
      sortable: true,
      sortAscendingText: this.localize("component.knx.config_panel.common.sort.ascending"),
      sortDescendingText: this.localize("component.knx.config_panel.common.sort.descending"),
      sortDefaultDirection: "asc",
      mapper: (item: FilterOption) => item.name,
    },
    secondaryField: {
      filterable: true,
      sortable: false,
      mapper: (item: FilterOption) => item.secondary,
    },
    badgeField: {
      filterable: false,
      sortable: false,
      mapper: (item: FilterOption) => String(item.count),
    },
  }));

  /** The options of every filter that has something to offer, with their number of suggestions. */
  private _filterOptions = memoize(
    (
      suggestions: EntitySuggestion[],
      project: KNXProject | null,
      _localize: unknown,
    ): { key: FilterKey; title: string; options: FilterOption[] }[] => {
      const counts = suggestionFilterCounts(this._facets(suggestions, project).values());
      const spaces = projectSpaceIndex(project?.locations).spaces;
      const applicationDevices = new Map<string, { names: Set<string>; manufacturer: string }>();
      Object.values(project?.devices ?? {}).forEach((device) => {
        if (!device.application || !counts.application.has(device.application)) return;
        const application = applicationDevices.get(device.application) ?? {
          names: new Set<string>(),
          manufacturer: device.manufacturer_name,
        };
        application.names.add(device.hardware_name || device.name);
        applicationDevices.set(device.application, application);
      });
      const options = (
        key: FilterKey,
        describe: (id: string) => { name: string; secondary?: string },
      ): FilterOption[] => [...counts[key]].map(([id, count]) => ({ id, count, ...describe(id) }));
      return [
        {
          key: "source" as const,
          title: this.localize("suggestions_providers_title"),
          options: options("source", (id) => ({ name: this._providerName(id) })),
        },
        {
          key: "platform" as const,
          title: this.localize("suggestions_platform"),
          options: options("platform", (id) => ({
            name: this._platformLabel(id as SupportedPlatform),
          })),
        },
        {
          key: "space" as const,
          title: this.localize("component.knx.config_panel.project.devices.locations"),
          options: options("space", (id) => ({
            name: spaces[id].name,
            secondary: spaces[id].parents.join(" → ") || undefined,
          })),
        },
        {
          key: "application" as const,
          title: this.localize("suggestions_filter_application"),
          options: options("application", (id) => ({
            // devices of one application program may be of different hardware
            name: [...(applicationDevices.get(id)?.names ?? [])].join(", ") || id,
            secondary: applicationDevices.get(id)?.manufacturer || undefined,
          })),
        },
        {
          key: "functionType" as const,
          title: this.localize("suggestions_filter_function_type"),
          options: options("functionType", (id) => {
            const functionType = FUNCTION_TYPE_NAMES[id];
            if (functionType) {
              return {
                name: this.localize(functionType),
                secondary: this._providerName("fn"),
              };
            }
            const functionalBlock = FUNCTIONAL_BLOCK_NAMES[id];
            return functionalBlock
              ? { name: functionalBlock, secondary: `FB ${id}` }
              : { name: id };
          }),
        },
        // a filter of a single option has nothing to choose from - the platform always shows
      ].filter(({ key, options: items }) => key === "platform" || items.length > 1);
    },
  );

  private _renderFilters(): TemplateResult {
    const config = this._filterConfig(this.localize);
    const filters = this._filterOptions(
      this._suggestionsTask.value?.suggestions ?? [],
      this._projectData,
      this.localize,
    );
    return html`${filters.map(
      ({ key, title, options }) => html`
        <knx-list-filter
          data-filter=${key}
          .data=${options}
          .config=${config}
          .selectedOptions=${this._filter[key]}
          .expanded=${this._expandedFilter === key}
          .narrow=${this.narrow}
          .filterTitle=${title}
          @selection-changed=${this._filterSelectionChanged}
          @expanded-changed=${this._filterExpandedChanged}
        ></knx-list-filter>
      `,
    )}`;
  }

  private _renderInfo(text: string, action?: TemplateResult): TemplateResult {
    return html`
      <ha-card outlined class="info-card">
        <div class="card-content">${text}</div>
        ${action ? html`<div class="card-actions">${action}</div>` : nothing}
      </ha-card>
    `;
  }

  private _renderResult(result: EntitySuggestionsResult): TemplateResult {
    const providers = suggestionProviders(result);
    if (providers.some((provider) => provider.hints?.state === "no_project")) {
      return this._renderInfo(
        this.localize("suggestions_no_project"),
        this._renderProjectUploadButton(),
      );
    }
    if (!this._showInfo) return html`${this._renderSuggestions()}`;
    return html`
      ${this._renderReimportNote()}${this._renderProviders(providers)}${this._renderSuggestions()}
    `;
  }

  /** Newer parser versions export more of what suggestions are derived from. */
  private _renderReimportNote(): TemplateResult | typeof nothing {
    const version = this.knx.projectInfo?.xknxproject_version;
    if (!projectReimportSuggested(version)) return nothing;
    return html`
      <ha-alert alert-type="info">
        ${this.localize("suggestions_reimport_project", { version: version ?? "?" })}
        <ha-button slot="action" appearance="plain" @click=${this._openProjectUploadDialog}>
          ${this.localize("component.knx.config_panel.dialogs.project_upload.title")}
        </ha-button>
      </ha-alert>
    `;
  }

  /** Every source of suggestions - what it does and what it has to offer. */
  private _renderProviders(providers: SuggestionProviderInfo[]): TemplateResult {
    return html`
      <ha-card outlined .header=${this.localize("suggestions_providers_title")}>
        ${providers.map((provider) => this._renderProvider(provider))}
      </ha-card>
    `;
  }

  private _renderProvider(provider: SuggestionProviderInfo): TemplateResult {
    const texts = PROVIDER_TEXTS[provider.id];
    const name = this._providerName(provider.id);
    const outdatedParser = provider.hints?.state === "outdated_parser";
    return html`
      <div class="row provider">
        <div class="row-content">
          <div class="provider-name">${name}</div>
          ${
            texts
              ? html`<div class="row-secondary">${this.localize(texts.description)}</div>`
              : nothing
          }
          <div class="row-secondary provider-status ${outdatedParser ? "existing" : ""}">
            ${this._providerStatus(provider)}
          </div>
        </div>
      </div>
    `;
  }

  private _providerName(providerId: string): string {
    const texts = PROVIDER_TEXTS[providerId];
    return texts ? this.localize(texts.name) : providerId;
  }

  /** How many suggestions a provider has - or why it has none. */
  private _providerStatus(provider: SuggestionProviderInfo): string {
    if (provider.count) {
      return this.localize("suggestions_provider_count", { count: provider.count });
    }
    const hints = provider.hints;
    if (provider.id === "fb") {
      switch (hints?.state) {
        case "outdated_parser":
          return this.localize("suggestions_outdated_parser", {
            version: `${hints.parser_version}`,
          });
        case "no_semantics":
          return this.localize("suggestions_no_semantics");
        case "ok":
          return this.localize("suggestions_no_supported_blocks", {
            functional_blocks: ((hints.functional_blocks_found as string[]) ?? []).join(", "),
          });
      }
    }
    if (provider.id === "fn") {
      switch (hints?.state) {
        case "outdated_parser":
          return this.localize("suggestions_outdated_parser", {
            version: `${hints.parser_version}`,
          });
        case "no_functions":
          return this.localize("suggestions_no_functions");
        case "ok":
          return this.localize("suggestions_no_supported_functions");
      }
    }
    if (provider.id === "cfg") {
      switch (hints?.state) {
        case "no_ui_entities":
          return this.localize("suggestions_no_ui_entities");
        case "ok":
          return this.localize("suggestions_no_similar_channels");
      }
    }
    return this.localize("suggestions_provider_none");
  }

  private _renderProjectUploadButton(): TemplateResult {
    return html`<ha-button @click=${this._openProjectUploadDialog}>
      ${this.localize("component.knx.config_panel.dialogs.project_upload.title")}
    </ha-button>`;
  }

  private _renderSuggestions(): TemplateResult | typeof nothing {
    if (!this._suggestionsTask.value?.suggestions.length) return nothing;
    const suggestions = this._visibleSuggestions();
    const selectedCount = this._selectableSuggestions().filter(
      (suggestion) => this._rowState(suggestion).selected,
    ).length;

    return html`
      ${
        suggestions.length
          ? nothing
          : this._renderInfo(this.localize("suggestions_no_match_filter"))
      }
      ${repeat(
        suggestionsByProvider(suggestions),
        // the panel owns its expansion - the key keeps it with its provider
        (provider) => provider.providerId,
        (provider) => this._renderProviderSuggestions(provider),
      )}
      <ha-tooltip class="ga-tooltip" trigger="manual"></ha-tooltip>
      <ha-tooltip class="ga-hover-tooltip" trigger="manual"></ha-tooltip>
      <div class="footer">
        <ha-button
          size="l"
          @click=${this._createSelected}
          ?disabled=${this._creating || !selectedCount}
        >
          <ha-svg-icon slot="start" .path=${mdiPlus}></ha-svg-icon>
          ${this.localize("suggestions_create_selected", { count: selectedCount })}
        </ha-button>
      </div>
    `;
  }

  /** The suggestions of one source - a group of one source never mixes with another's. */
  private _renderProviderSuggestions(provider: ProviderSuggestions): TemplateResult {
    const count = provider.groups.reduce((sum, group) => sum + group.suggestions.length, 0);
    return html`
      <knx-sticky-expansion-panel
        expanded
        class="provider-panel"
        data-provider-id=${provider.providerId}
      >
        <div slot="header" class="provider-heading">
          <span class="provider-title">${this._providerName(provider.providerId)}</span>
          <span class="provider-count">
            ${this.localize("suggestions_provider_count", { count })}
          </span>
        </div>
        <div class="provider-groups">
          ${provider.groups.map((group) => this._renderGroup(group))}
        </div>
      </knx-sticky-expansion-panel>
    `;
  }

  private _renderGroup(group: SuggestionGroup): TemplateResult {
    const { providerId, groupId, groupName, suggestions: groupSuggestions } = group;
    const providerGroups = PROVIDER_GROUPS[providerId];
    // created suggestions are done - there is nothing left to select
    const selectable = groupSuggestions.filter(
      (suggestion) => this._rowState(suggestion).status !== "created",
    );
    const selectedCount = selectable.filter(
      (suggestion) => this._rowState(suggestion).selected,
    ).length;
    const selectAllLabel = this.localize(providerGroups?.selectAll ?? "suggestions_select_all");
    // a group without a name still needs a title - eg. a function of no room
    const title = providerGroups ? groupName || groupId : `${groupId} ${groupName}`;
    return html`
      <ha-card outlined class="device-card">
        <div class="card-header">
          ${
            groupSuggestions.length > 1
              ? html`<ha-checkbox
                  data-provider-id=${providerId}
                  data-group-id=${groupId}
                  .checked=${selectable.length > 0 && selectedCount === selectable.length}
                  .indeterminate=${selectedCount > 0 && selectedCount < selectable.length}
                  .disabled=${this._creating || !selectable.length}
                  title=${selectAllLabel}
                  aria-label=${selectAllLabel}
                  @change=${this._groupSelectedChanged}
                ></ha-checkbox>`
              : nothing
          }
          <span>${title}</span>
        </div>
        ${groupSuggestions.map((suggestion) => this._renderRow(suggestion))}
      </ha-card>
    `;
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this._hideGaTooltips();
  }

  private async _showGaTooltip(slot: GaTooltipSlot, chip: HTMLElement): Promise<void> {
    if (slot.chip !== chip) slot.chip?.classList.remove("active");
    slot.chip = chip;
    // the tooltip has to finish hiding before it can be shown again - eg. when moving to the next chip
    await slot.hiding;
    const tooltip = slot.tooltip();
    if (!tooltip || slot.chip !== chip) return;
    tooltip.textContent = chip.dataset.gaName ?? "";
    tooltip.anchor = chip;
    tooltip.open = true;
    chip.classList.add("active");
  }

  private _hideGaTooltip(slot: GaTooltipSlot): void {
    slot.chip?.classList.remove("active");
    slot.chip = undefined;
    const tooltip = slot.tooltip();
    if (tooltip?.open) {
      slot.hiding = tooltip.hide();
    }
  }

  /** Hides the tooltip - and the one of a hovered chip shown next to it while it is pinned. */
  private _hideGaTooltips(): void {
    this._gaTooltipPinned = false;
    window.removeEventListener("pointerdown", this._gaTooltipOutsidePointerDown);
    this._hideGaTooltip(this._gaTooltipSlot);
    this._hideGaTooltip(this._gaHoverTooltipSlot);
  }

  // mouse: show immediately on hover - next to a pinned tooltip, to compare the two
  private _gaChipPointerEnter = (ev: PointerEvent): void => {
    if (ev.pointerType !== "mouse") return;
    const chip = ev.currentTarget as HTMLElement;
    if (!this._gaTooltipPinned) {
      this._showGaTooltip(this._gaTooltipSlot, chip);
      window.addEventListener("pointerdown", this._gaTooltipOutsidePointerDown);
    } else if (chip !== this._gaTooltipSlot.chip) {
      this._showGaTooltip(this._gaHoverTooltipSlot, chip);
    }
  };

  private _gaChipPointerLeave = (ev: PointerEvent): void => {
    if (ev.pointerType !== "mouse") return;
    if (this._gaTooltipPinned) {
      this._hideGaTooltip(this._gaHoverTooltipSlot);
    } else {
      this._hideGaTooltips();
    }
  };

  // Any pointer: pin on click or tap, unpin on the next one. The pointer type of a click
  // can't be relied on - iOS reports a tap as a click of a mouse.
  private _gaChipClick = (ev: Event): void => {
    const chip = ev.currentTarget as HTMLElement;
    const slot = this._gaTooltipSlot;
    if (this._gaTooltipPinned) {
      const unpin = slot.chip === chip;
      this._hideGaTooltips();
      if (unpin) return;
    }
    // a hovering mouse shows it already
    if (slot.chip !== chip) this._showGaTooltip(slot, chip);
    this._gaTooltipPinned = true;
    window.addEventListener("pointerdown", this._gaTooltipOutsidePointerDown);
  };

  private _gaTooltipOutsidePointerDown = (ev: PointerEvent): void => {
    const chip = this._gaTooltipSlot.chip;
    if (chip && ev.composedPath().includes(chip)) return;
    this._hideGaTooltips();
  };

  private _renderRow(suggestion: EntitySuggestion): TemplateResult {
    const rowState = this._rowState(suggestion);
    const platformSuggestion = suggestion.suggestions[rowState.platform]!;
    const platformStyle = getPlatformStyle(rowState.platform);
    const platformColor = `color: ${platformStyle.color};`;
    const done = rowState.status === "created";
    const existingEntitiesInfo = suggestion.existing_entity_ids.length
      ? this.localize("suggestions_already_configured", {
          entities: suggestion.existing_entity_ids.join(", "),
        })
      : undefined;
    const templateEntityInfo = this._templateEntityInfo(suggestion, rowState.platform);
    const overlapInfo = this._overlapInfo(suggestion);
    return html`
      <div class="row">
        <ha-checkbox
          data-suggestion-id=${suggestion.id}
          .checked=${rowState.selected && !done}
          .disabled=${this._creating || done}
          @change=${this._rowSelectedChanged}
        ></ha-checkbox>
        <div class="row-content">
          <div class="row-header">
            <div class="row-title">
              <div class="row-heading">
                <span class="channel-name">${suggestion.secondary_info}</span>
                ${platformSuggestion.matched_group_addresses.map(
                  (ga) =>
                    html`<span
                      class="ga-chip"
                      data-ga-name=${ga.name}
                      @pointerenter=${this._gaChipPointerEnter}
                      @pointerleave=${this._gaChipPointerLeave}
                      @click=${this._gaChipClick}
                      >${ga.address}</span
                    >`,
                )}
              </div>
              ${
                templateEntityInfo
                  ? html`<div class="row-secondary template-entity">${templateEntityInfo}</div>`
                  : nothing
              }
            </div>
            ${
              suggestion.platform_options.length > 1
                ? html`
                    <ha-select
                      data-suggestion-id=${suggestion.id}
                      .label=${this.localize("suggestions_platform")}
                      .disabled=${this._creating || done}
                      .options=${this._platformOptions(suggestion)}
                      .value=${rowState.platform}
                      required
                      @selected=${this._rowPlatformChanged}
                    ></ha-select>
                  `
                : html`
                    <span class="platform">
                      <ha-svg-icon
                        .path=${platformStyle.iconPath}
                        style=${platformColor}
                      ></ha-svg-icon>
                      ${this._platformLabel(rowState.platform)}
                    </span>
                  `
            }
          </div>
          <div class="row-main">
            <ha-input
              data-suggestion-id=${suggestion.id}
              .label=${this.localize("ui.common.name")}
              .value=${rowState.name}
              ?disabled=${this._creating || done}
              @change=${this._rowNameChanged}
            ></ha-input>
            ${this._renderArea(suggestion, rowState, done)}
          </div>
          ${
            existingEntitiesInfo
              ? html`<div class="row-secondary existing">${existingEntitiesInfo}</div>`
              : nothing
          }
          ${
            overlapInfo
              ? html`<div class="row-secondary overlap ${overlapInfo.conflict ? "existing" : ""}">
                  ${overlapInfo.text}
                </div>`
              : nothing
          }
          ${
            rowState.status === "error"
              ? html`<ha-alert alert-type="error">${rowState.errorMessage}</ha-alert>`
              : nothing
          }
        </div>
        <div class="row-actions">
          ${rowState.status === "creating" ? html`<ha-spinner size="small"></ha-spinner>` : nothing}
          ${
            done
              ? html`<ha-svg-icon class="success" .path=${mdiCheckCircle}></ha-svg-icon>`
              : nothing
          }
          ${
            rowState.status === "error"
              ? html`<ha-svg-icon class="error" .path=${mdiAlertCircle}></ha-svg-icon>`
              : nothing
          }
          <ha-icon-button
            data-suggestion-id=${suggestion.id}
            .label=${this.localize("suggestions_open_in_editor")}
            .path=${mdiOpenInNew}
            .disabled=${this._creating || done}
            @click=${this._openInEditorClicked}
          ></ha-icon-button>
        </div>
      </div>
    `;
  }

  /**
   * The other suggestions for the same channel, by name, platform, area and source -
   * a conflict if any of them is to be created along with this one.
   */
  private _overlapInfo(
    suggestion: EntitySuggestion,
  ): { text: string; conflict: boolean } | undefined {
    if (!suggestion.overlapping_suggestion_ids?.length) return undefined;
    const byId = this._suggestionsById(this._suggestionsTask.value?.suggestions ?? []);
    const others = suggestion.overlapping_suggestion_ids
      .map((id) => byId.get(id))
      .filter((other): other is EntitySuggestion => !!other);
    if (!others.length) return undefined;
    const ownState = this._rowState(suggestion);
    const wanted = (rowState: RowState) => rowState.selected || rowState.status === "created";
    const conflict =
      wanted(ownState) &&
      ownState.status !== "created" &&
      others.some((other) => wanted(this._rowState(other)));
    const describe = (other: EntitySuggestion) => {
      const rowState = this._rowState(other);
      const details = [
        this._platformLabel(rowState.platform),
        other.suggested_area?.name,
        this._providerName(other.source),
      ].filter(Boolean);
      return `${rowState.name} (${details.join(", ")})`;
    };
    return {
      text: this.localize("suggestions_same_channel", {
        suggestions: others.map(describe).join("; "),
      }),
      conflict,
    };
  }

  /** The entity a suggestion copies its configuration of a platform from, if it has one. */
  private _templateEntityInfo(
    suggestion: EntitySuggestion,
    platform: SupportedPlatform,
  ): string | undefined {
    const entityId = templateEntityIdsByPlatform(suggestion)[platform];
    if (typeof entityId !== "string") return undefined;
    return this.localize("suggestions_template_entity", {
      entity: this._templateEntityStates?.[entityId]?.attributes.friendly_name ?? entityId,
    });
  }

  /** The area picker of a row - only if the backend has areas, so it takes one too. */
  private _renderArea(
    suggestion: EntitySuggestion,
    rowState: RowState,
    done: boolean,
  ): TemplateResult | typeof nothing {
    const projectAreas = this._projectAreasTask.value;
    if (!projectAreas) return nothing;
    return html`
      <knx-area-picker
        data-suggestion-id=${suggestion.id}
        .projectAreas=${projectAreas}
        .value=${this._area(suggestion, rowState)}
        .disabled=${this._creating || done}
        @value-changed=${this._rowAreaChanged}
      ></knx-area-picker>
    `;
  }

  /** The area of a new entity - the one picked, or the suggested one. */
  private _area(suggestion: EntitySuggestion, rowState: RowState): RegistryAreaOption | undefined {
    if (rowState.area !== undefined) return rowState.area ?? undefined;
    const { suggested_area: suggested, space_id: spaceId } = this._nameSource(suggestion);
    if (!suggested || !spaceId) return undefined;
    // the room of the picker's list - reloaded after creating, and the space of a
    // suggestion may be a segment of it
    const room = this._projectAreasTask.value?.find((area) => area.name === suggested.name);
    if (room?.area_id && this._areas?.[room.area_id]) return { area_id: room.area_id };
    return { area_from_space: room?.space_id ?? spaceId };
  }

  private _platformLabel(platform: SupportedPlatform): string {
    // optional on purpose: platforms without a loaded title fall back to the platform name.
    return this.localize.optional(`component.${platform}.title`) || platform;
  }

  private _platformOptions(suggestion: EntitySuggestion): HaSelectOption[] {
    const offered = this._offeredPlatforms(suggestion);
    return suggestion.platform_options.map((platform) => ({
      value: platform,
      label: this._platformLabel(platform),
      iconPath: getPlatformStyle(platform).iconPath,
      // filtered out by the platform filter
      disabled: !offered.includes(platform),
    }));
  }

  private _suggestionOfEvent(ev: Event): EntitySuggestion | undefined {
    const suggestionId = (ev.currentTarget as HTMLElement).getAttribute("data-suggestion-id");
    if (!suggestionId) return undefined;
    return this._suggestionsTask.value?.suggestions.find(
      (suggestion) => suggestion.id === suggestionId,
    );
  }

  private _rowSelectedChanged = (ev: Event) => {
    const suggestion = this._suggestionOfEvent(ev);
    if (!suggestion) return;
    this._updateRowState(suggestion, { selected: (ev.target as HTMLInputElement).checked });
  };

  private _groupSelectedChanged = (ev: Event) => {
    const target = ev.currentTarget as HTMLElement;
    const providerId = target.getAttribute("data-provider-id");
    const groupId = target.getAttribute("data-group-id");
    this._selectSuggestions(
      (ev.target as HTMLInputElement).checked,
      (suggestion) => suggestion.source === providerId && suggestion.group_id === groupId,
    );
  };

  private _selectAllClicked = () => {
    this._selectSuggestions(true);
  };

  private _deselectAllClicked = () => {
    this._selectSuggestions(false);
  };

  /** Selects or deselects the shown suggestions still to be created - all of them, or the ones matching. */
  private _selectSuggestions(
    selected: boolean,
    matches: (suggestion: EntitySuggestion) => boolean = () => true,
  ) {
    const rowStates = { ...this._rowStates };
    this._selectableSuggestions().forEach((suggestion) => {
      if (!matches(suggestion)) return;
      rowStates[suggestion.id] = { ...this._storedRowState(suggestion), selected };
    });
    this._rowStates = rowStates;
  }

  private _showFiltersChanged(ev: HASSDomEvent<HASSDomEvents["show-filters-changed"]>): void {
    this._showFilters = ev.detail.value;
  }

  private _toggleInfo(): void {
    this._showInfo = !this._showInfo;
  }

  private _clearFilters(): void {
    this._filter = EMPTY_SUGGESTION_FILTER;
  }

  private _filterSelectionChanged(ev: HASSDomEvent<ListFilterSelectionChangedEvent>): void {
    const key = (ev.currentTarget as HTMLElement).getAttribute("data-filter") as FilterKey;
    const filter = { ...this._filter, [key]: ev.detail.value };
    // a filtered list is about its matches - the general notes make way for them
    if (!activeSuggestionFilterCount(this._filter) && activeSuggestionFilterCount(filter)) {
      this._showInfo = false;
    }
    this._filter = filter;
  }

  private _filterExpandedChanged(ev: HASSDomEvent<ListFilterExpandedChangedEvent>): void {
    const key = (ev.currentTarget as HTMLElement).getAttribute("data-filter") as FilterKey;
    if (ev.detail.expanded) {
      this._expandedFilter = key;
    } else if (this._expandedFilter === key) {
      this._expandedFilter = null;
    }
  }

  private _rowNameChanged = (ev: Event) => {
    const suggestion = this._suggestionOfEvent(ev);
    if (!suggestion) return;
    this._updateRowState(suggestion, { name: (ev.target as HTMLInputElement).value });
  };

  private _rowAreaChanged = (ev: CustomEvent) => {
    const suggestion = this._suggestionOfEvent(ev);
    if (!suggestion) return;
    this._updateRowState(suggestion, { area: ev.detail.value ?? null });
  };

  private _rowPlatformChanged = (ev: HaSelectSelectEvent<SupportedPlatform>) => {
    const suggestion = this._suggestionOfEvent(ev);
    if (!suggestion) return;
    this._updateRowState(suggestion, { platform: ev.detail.value });
  };

  private _openInEditorClicked = (ev: Event) => {
    const suggestion = this._suggestionOfEvent(ev);
    if (!suggestion) return;
    const rowState = this._rowState(suggestion);
    navigate(`/knx/entities/create/${rowState.platform}`, {
      // read from `history.state` by knx-create-entity to prefill the form
      data: {
        entityData: this._entityData(suggestion, rowState),
      },
    });
  };

  private _entityData(suggestion: EntitySuggestion, rowState: RowState): EntityData {
    const area = this._area(suggestion, rowState);
    return {
      entity: {
        name: rowState.name,
        device_info: null,
        entity_category: null,
      },
      knx: suggestion.suggestions[rowState.platform]!.knx,
      ...(area && { registry: { area } }),
    };
  }

  private async _createSelected() {
    // suggestions that are filtered out are not created
    const suggestions = this._visibleSuggestions();
    this._creating = true;
    try {
      for (const suggestion of suggestions) {
        const rowState = this._rowState(suggestion);
        if (!rowState.selected || rowState.status === "created") continue;
        this._updateRowState(suggestion, { status: "creating" });
        const createData = {
          platform: rowState.platform,
          data: this._entityData(suggestion, rowState),
        };
        try {
          // validate before creation for proper error messages
          // eslint-disable-next-line no-await-in-loop
          const validationResult = await validateEntity(this._api, createData);
          if (validationResult.success === false) {
            this._updateRowState(suggestion, {
              status: "error",
              errorMessage: `${validationResult.error_base}: ${validationResult.errors
                .map((error) => `${error.message} in ${error.path?.join(" / ")}`)
                .join(", ")}`,
            });
            continue;
          }
          // eslint-disable-next-line no-await-in-loop
          const result = await createEntity(this._api, createData);
          if (result.success === false) {
            this._updateRowState(suggestion, {
              status: "error",
              errorMessage: result.error_base,
            });
            continue;
          }
          logger.debug("created entity", result.entity_id, "for", suggestion.id);
          this._updateRowState(suggestion, {
            status: "created",
            selected: false,
            // the one it was created as - whatever is filtered later
            platform: rowState.platform,
          });
        } catch (err) {
          logger.error("Error creating entity", err);
          this._updateRowState(suggestion, {
            status: "error",
            errorMessage: `${err}`,
          });
        }
      }
    } finally {
      this._creating = false;
      this._entitiesByGroupCtx?.reload();
      // areas created meanwhile are Home Assistant areas now
      this._projectAreasTask.run();
    }
  }

  /** Back to where the suggestions were opened from, leaving no history entry. */
  private _exitSuggestions = () => {
    exitFlow("/knx/entities/view");
  };

  private _openProjectUploadDialog() {
    // a finished upload reloads `knx` - the suggestions follow its project info
    showKnxProjectUploadDialog(this, { knx: this.knx });
  }

  static styles = css`
    :host {
      display: block;
      height: 100%;
    }

    /* the layout leaves scrolling to its content */
    .scroller {
      height: 100%;
      overflow-y: auto;
    }

    /* Expanded list filters divide the available pane/dialog height as flex children. */
    [slot="filter-pane"] {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
    }

    .info-toggle[aria-pressed="true"] {
      color: var(--primary-color);
    }

    .toolbar-actions {
      display: flex;
      align-items: center;
      gap: var(--ha-space-4, 16px);
      white-space: nowrap;
      color: var(--secondary-text-color);
    }

    .hidden-count {
      font-size: 0.85rem;
    }

    .content {
      margin: 20px auto 80px;
      max-width: 820px;
      padding: 0 16px;
    }

    .header {
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }

    ha-label.beta {
      --ha-label-background-color: var(--primary-color);
      --ha-label-background-opacity: 0.2;
      text-transform: uppercase;
    }

    ha-card {
      display: block;
      margin-bottom: 16px;
    }

    .row.provider {
      align-items: center;
    }

    .provider-name {
      font-weight: var(--ha-font-weight-medium, 500);
    }

    knx-sticky-expansion-panel.provider-panel {
      margin-bottom: 16px;
      --sticky-expansion-panel-header-padding: 4px 16px 4px 8px;
      --sticky-expansion-panel-content-padding: 0;
    }

    /* the cards of the groups stand out against the tinted body of the panel,
       its header keeps the card color */
    .provider-groups {
      padding: 16px 16px 0;
      background-color: var(--primary-background-color);
      /* the margin of the last card stays inside the tinted area */
      display: flow-root;
    }

    .provider-heading {
      display: flex;
      flex: 1;
      align-items: baseline;
      gap: 12px;
      min-width: 0;
    }

    .provider-title {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: var(--ha-font-size-l, 16px);
      font-weight: var(--ha-font-weight-medium, 500);
    }

    .provider-count {
      color: var(--secondary-text-color);
      font-size: var(--ha-font-size-s, 12px);
      white-space: nowrap;
    }

    .content > ha-alert {
      margin: 0 0 16px;

      & ha-button {
        white-space: nowrap;
      }
    }

    .device-card .card-header {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .info-card .card-content {
      color: var(--secondary-text-color);
    }

    .card-actions {
      padding: 0 8px 8px;
    }

    .row {
      display: flex;
      align-items: flex-start;
      padding: 8px 16px;
      border-top: 1px solid var(--divider-color);
      gap: 8px;
    }

    .row-content {
      flex-grow: 1;
      min-width: 0;
    }

    /* where a suggestion comes from on the left, its platform on the right */
    .row-header {
      display: flex;
      align-items: center;
      gap: 8px 16px;
      min-height: 48px;
      padding-bottom: 8px;

      & ha-select {
        min-width: 140px;
      }
    }

    .row-title {
      flex-grow: 1;
      min-width: 0;
    }

    .row-heading {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 8px;
    }

    .row-main {
      display: flex;
      gap: 16px;
      padding-bottom: 8px;

      & ha-input {
        flex: 3 1 0;
        min-width: 0;
        /* its space below would push the field off the line of the area picker */
        --ha-input-padding-bottom: 0;
      }

      & knx-area-picker {
        flex: 2 1 0;
        min-width: 0;
      }
    }

    .device-card {
      container-type: inline-size;
    }

    /* narrow cards: checkbox, origin and actions in the first line, then platform,
       name and area each across the whole row - not indented by the checkbox */
    @container (max-width: 500px) {
      .row {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr) auto;
        gap: 8px;
      }

      .row-content,
      .row-header,
      .row-main {
        display: contents;
      }

      .row-content > *,
      .row-header > *,
      .row-main > * {
        grid-column: 1 / -1;
      }

      .row > ha-checkbox,
      .row-header > .row-title,
      .row-actions {
        grid-row: 1;
        grid-column: auto;
      }

      /* on the line of the title and the actions, which are centered too */
      .row-title,
      .row > ha-checkbox {
        align-self: center;
      }
    }

    .platform {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      color: var(--secondary-text-color);
      white-space: nowrap;
    }

    .row-secondary {
      margin-top: 4px;
      color: var(--secondary-text-color);
      font-size: var(--ha-font-size-s, 12px);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 8px;
    }

    .row-secondary.existing {
      color: var(--warning-color);
    }

    .ga-chip {
      background-color: var(--secondary-background-color);
      border-radius: 10px;
      padding: 1px 8px;
      font-family: var(--ha-font-family-code, monospace);
      cursor: default;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 150ms ease-in-out;

      /* the chip the tooltip is shown for */
      &.active {
        background-color: rgba(var(--rgb-primary-color), 0.2);
        color: var(--primary-text-color);
      }
    }

    .ga-tooltip,
    .ga-hover-tooltip {
      text-align: center;
      text-wrap: balance;
    }

    .row-actions {
      display: flex;
      align-items: center;
      gap: 4px;

      & .success {
        color: var(--success-color);
      }

      & .error {
        color: var(--error-color);
      }
    }

    ha-alert {
      display: block;
      margin-top: 8px;
    }

    .footer {
      display: flex;
      justify-content: flex-end;
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-entities-suggestions": KNXEntitiesSuggestions;
  }
}
