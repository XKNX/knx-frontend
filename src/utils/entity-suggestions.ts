import { compare, validate } from "compare-versions";

import type {
  EntitySuggestion,
  EntitySuggestionsResult,
  KNXProject,
  KNXSpace,
  SuggestionProviderHints,
} from "../types/websocket";

// project data of older xknxproject versions lacks information suggestions are
// derived from (eg. the group object tree) or has it wrong (object numbers of sub-modules)
export const SUGGESTIONS_MIN_XKNXPROJECT_VERSION = "3.11.1";

/** Whether suggestions may get better by importing the project file again. */
export const projectReimportSuggested = (parserVersion: string | undefined): boolean => {
  // a version that can't be compared is not a released one - nothing to tell about it
  if (parserVersion && !validate(parserVersion)) return false;
  return compare(parserVersion || "0.0.0", SUGGESTIONS_MIN_XKNXPROJECT_VERSION, "<");
};

export interface SuggestionProviderInfo {
  id: string;
  // undefined if the backend lists suggestions of a provider without reporting hints for it
  hints?: SuggestionProviderHints;
  // number of suggestions originating from this provider
  count: number;
}

/**
 * Every provider the backend knows about, in the order it reports them -
 * whether it has suggestions or not, and whether this panel knows it or not.
 */
export const suggestionProviders = (result: EntitySuggestionsResult): SuggestionProviderInfo[] => {
  const providers = new Map<string, SuggestionProviderInfo>();
  Object.entries(result.providers).forEach(([id, hints]) => {
    providers.set(id, { id, hints, count: 0 });
  });
  result.suggestions.forEach((suggestion) => {
    const provider = providers.get(suggestion.source) ?? { id: suggestion.source, count: 0 };
    provider.count += 1;
    providers.set(suggestion.source, provider);
  });
  return [...providers.values()];
};

export interface SuggestionGroup {
  providerId: string;
  groupId: string;
  groupName: string;
  suggestions: EntitySuggestion[];
}

export interface ProviderSuggestions {
  providerId: string;
  groups: SuggestionGroup[];
}

/**
 * Suggestions by the provider they originate from, and by their group within it.
 * Providers, groups and suggestions keep the order the backend lists them in.
 * A group id is only unique within its provider - `fb` and `cfg` both use the
 * individual address of a device, `fn` the identifier of a space.
 */
export const suggestionsByProvider = (suggestions: EntitySuggestion[]): ProviderSuggestions[] => {
  const providers = new Map<string, Map<string, SuggestionGroup>>();
  suggestions.forEach((suggestion) => {
    const groups = providers.get(suggestion.source) ?? new Map<string, SuggestionGroup>();
    providers.set(suggestion.source, groups);
    const group = groups.get(suggestion.group_id) ?? {
      providerId: suggestion.source,
      groupId: suggestion.group_id,
      groupName: suggestion.group_name,
      suggestions: [],
    };
    groups.set(suggestion.group_id, group);
    group.suggestions.push(suggestion);
  });
  return [...providers.entries()].map(([providerId, groups]) => ({
    providerId,
    groups: [...groups.values()],
  }));
};

/** Selected option ids per filter - an empty list doesn't filter. */
export interface SuggestionFilter {
  // id of the provider a suggestion originates from
  source: string[];
  // HA domain an entity can be created for
  platform: string[];
  // identifier of a space of the ETS building structure
  space: string[];
  // application program of the device a suggestion belongs to
  application: string[];
  // functional block number (`fb`) or function type id (`fn`)
  functionType: string[];
}

export const EMPTY_SUGGESTION_FILTER: SuggestionFilter = {
  source: [],
  platform: [],
  space: [],
  application: [],
  functionType: [],
};

/** What a suggestion can be filtered by - one list of option ids per filter. */
export type SuggestionFacets = SuggestionFilter;

export interface ProjectSpace {
  name: string;
  // names of the enclosing spaces, outermost first
  parents: string[];
}

export interface ProjectSpaceIndex {
  // key: identifier of a space
  spaces: Record<string, ProjectSpace>;
  // individual address -> identifier of the innermost space listing the device
  spaceByDevice: Record<string, string>;
}

export const projectSpaceIndex = (
  locations: Record<string, KNXSpace> | null | undefined,
): ProjectSpaceIndex => {
  const index: ProjectSpaceIndex = { spaces: {}, spaceByDevice: {} };
  const walk = (spaces: Record<string, KNXSpace>, parents: string[]) => {
    Object.values(spaces).forEach((space) => {
      index.spaces[space.identifier] = { name: space.name, parents };
      space.devices.forEach((ia) => {
        index.spaceByDevice[ia] = space.identifier;
      });
      walk(space.spaces, [...parents, space.name]);
    });
  };
  walk(locations ?? {}, []);
  return index;
};

/**
 * The filter option ids a suggestion matches. Its group is either a device of the
 * project (by individual address) or a space (by identifier) - a device brings its
 * application program and the space it is placed in.
 */
export const suggestionFacets = (
  suggestion: EntitySuggestion,
  project: KNXProject | null,
  spaceIndex: ProjectSpaceIndex,
): SuggestionFacets => {
  const device = project?.devices[suggestion.group_id];
  const space = device
    ? spaceIndex.spaceByDevice[suggestion.group_id]
    : suggestion.group_id in spaceIndex.spaces
      ? suggestion.group_id
      : undefined;
  const { functional_blocks: functionalBlocks, function_type: functionType } = suggestion.metadata;
  return {
    source: [suggestion.source],
    platform: suggestion.platform_options,
    space: space ? [space] : [],
    application: device?.application ? [device.application] : [],
    functionType: [
      ...(Array.isArray(functionalBlocks) ? functionalBlocks.map(String) : []),
      ...(typeof functionType === "string" ? [functionType] : []),
    ],
  };
};

const FILTER_KEYS = Object.keys(EMPTY_SUGGESTION_FILTER) as (keyof SuggestionFilter)[];

/** Every active filter has to match one of its selected options. */
export const matchesSuggestionFilter = (
  facets: SuggestionFacets,
  filter: SuggestionFilter,
): boolean =>
  FILTER_KEYS.every(
    (key) => !filter[key].length || facets[key].some((id) => filter[key].includes(id)),
  );

export const activeSuggestionFilterCount = (filter: SuggestionFilter): number =>
  FILTER_KEYS.filter((key) => filter[key].length).length;

/** Number of suggestions per option id of every filter, in order of first appearance. */
export const suggestionFilterCounts = (
  facets: Iterable<SuggestionFacets>,
): Record<keyof SuggestionFilter, Map<string, number>> => {
  const counts = {
    source: new Map<string, number>(),
    platform: new Map<string, number>(),
    space: new Map<string, number>(),
    application: new Map<string, number>(),
    functionType: new Map<string, number>(),
  };
  for (const item of facets) {
    FILTER_KEYS.forEach((key) => {
      new Set(item[key]).forEach((id) => counts[key].set(id, (counts[key].get(id) ?? 0) + 1));
    });
  }
  return counts;
};

// names of the functional blocks suggestions are derived from - as in the
// KNX specification, matching `storage/dpa.py` of the integration
export const FUNCTIONAL_BLOCK_NAMES: Record<string, string> = {
  "180": "DHW Temperature Sensor",
  "187": "Collector Temperature Sensor",
  "320": "Outside Temperature Sensor",
  "321": "Room Temperature Sensor",
  "322": "Supply Air Temperature Sensor",
  "323": "Return Air Temperature Sensor",
  "324": "Flow Water Temperature Sensor",
  "325": "Return Water Temperature Sensor",
  "326": "Condenser Flow Water Temperature Sensor",
  "327": "Condenser Return Water Temperature Sensor",
  "328": "Discharge Temperature Sensor",
  "329": "Floor Temperature Sensor",
  "330": "Outside AQ Sensor",
  "331": "Room AQ Sensor",
  "332": "Supply AQ Sensor",
  "333": "Return AQ Sensor",
  "336": "Outside Relative Humidity Sensor",
  "337": "Room Relative Humidity Sensor",
  "338": "Supply Air Relative Humidity Sensor",
  "339": "Return Air Relative Humidity Sensor",
  "343": "Window Switch",
  "344": "Dew Point Status Sensor",
  "345": "Presence Detector",
  "348": "Sun Intensity Sensor",
  "372": "Fan Actuator",
  "398": "Room Temperature Setpoint Manager",
  "399": "Room Temperature Controller",
  "409": "Indoor Brightness Sensor",
  "410": "Indoor Luminance Sensor",
  "417": "Light Switching Actuator Basic",
  "418": "Light Dimming Actuator Basic",
  "422": "Colour Actuator xyY",
  "423": "Colour Actuator RGB(W)",
  "427": "Colour Temperature Actuator",
  "800": "Sunblind Actuator Basic",
  "802": "Wind Sensor",
  "803": "Rain Sensor",
  "804": "Frost Sensor",
  "1002": "Alarm Source",
  "1013": "Atmospheric Pressure Sensor",
  "1014": "General Purpose Digital Input",
  "1015": "General Purpose Analog Input",
  "1016": "General Purpose Temperature Sensor",
  "1018": "General Purpose Digital Output",
  "1019": "General Purpose Analog Output",
  "1021": "Lock Sensor",
  "1101": "MDC Heat Meter",
  "1102": "MDC Heat Cost Allocator",
  "1103": "MDC Water Meter",
  "1104": "MDC Electricity Meter",
  "1105": "MDC Gas Meter",
  "1110": "MDC Generic Meter",
};
