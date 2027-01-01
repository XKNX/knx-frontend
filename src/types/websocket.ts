import type { SupportedPlatform } from "./entity_data";

export interface KNXBaseData {
  connection_info: KNXInfoData;
  dpt_metadata: Record<string, DPTMetadata>;
  project_info: KNXProjectInfo | null;
  supported_platforms: SupportedPlatform[];
}

export interface KNXInfoData {
  version: string;
  connected: boolean;
  current_address: string;
  telegram_backend: string;
  telegram_retention: number | null;
  telegram_max_count: number | null;
}

export interface DPTComplexFieldSchema {
  name: string;
  type: "integer" | "string" | "float" | "boolean" | "enum";
  required: boolean;
  default?: number | boolean | string;
  options?: string[];
  value_min?: number;
  value_max?: number;
  resolution?: number;
}

export interface DPTMetadata {
  dpt_class: "numeric" | "enum" | "complex" | "string";
  main: number;
  sub: number | null;
  name: string | null; // TODO: remove in favour of translation?
  unit: string | null;
  sensor_device_class: string | null;
  sensor_state_class: string | null;
  payload_length: number;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  schema?: DPTComplexFieldSchema[];
}

export interface KNXEntityIdentifier {
  platform: string;
  unique_id: string;
  /** null for an entity without an entity registry entry */
  entity_id: string | null;
  ui: boolean;
  disabled: boolean;
}

export interface ExposeGroupAddress {
  ga: string;
  ui: boolean; // ui or yaml expose
}

export interface KNXProjectInfo {
  name: string;
  last_modified: string | null;
  tool_version: string;
  xknxproject_version: string;
}

/** Lifecycle of the backend telegram store; `undefined` on backends that predate the field. */
export type TelegramStoreStatus = "initializing" | "ready";

/** Websocket error code returned while the telegram store is still initializing. */
export const ERR_TELEGRAM_STORE_INITIALIZING = "telegram_store_initializing";

// this has to match `EntitySuggestionsResult` and related types in
// the integrations `storage/entity_suggestions/const.py`
export interface SuggestedGroupAddress {
  address: string;
  name: string;
}

export interface PlatformSuggestion {
  // `knx` options of EntityData
  knx: Record<string, unknown>;
  matched_group_addresses: SuggestedGroupAddress[];
  // source references that could not be assigned to a config key
  unmatched: string[];
}

export interface EntitySuggestion {
  id: string;
  // provider id this suggestion originates from - a key of `EntitySuggestionProviderHints`
  source: string;
  suggested_name: string;
  // group suggestions are rendered in, eg. a device - unique within its `source`
  group_id: string;
  group_name: string;
  // additional info for the suggestion, eg. a channel name
  secondary_info: string;
  // platforms able to represent this suggestion - first item is the default
  platform_options: SupportedPlatform[];
  suggestions: Record<SupportedPlatform, PlatformSuggestion>;
  existing_entity_ids: string[];
  // other suggestions of the result that likely control the same channel - not transitive;
  // the one listed first is preferred. Added by https://github.com/home-assistant/core/pull/197016
  overlapping_suggestion_ids?: string[];
  // provider specific details about where the suggestion comes from
  metadata: Record<string, unknown>;
  // space of the ETS building structure the suggestion is placed in; added like `suggested_area`
  space_id?: string | null;
  // area of the ETS building structure - null if not placed in a room; added by
  // https://github.com/home-assistant/core/pull/195147, undefined on older backends
  suggested_area?: SuggestedArea | null;
}

export interface SuggestedArea {
  // name of the area to get or create
  name: string;
  floor: string | null;
  // id of an existing area of this name - null if it is created with the entity
  area_id: string | null;
}

/** A room, corridor, stairway or area of the ETS building structure. */
export interface ProjectArea extends SuggestedArea {
  space_id: string;
}

// provider specific information - every provider reports at least a `state`
export interface SuggestionProviderHints {
  state?: string;
  [key: string]: unknown;
}

export interface FunctionalBlockProviderHints extends SuggestionProviderHints {
  state: "ok" | "no_project" | "outdated_parser" | "no_semantics";
  parser_version?: string;
  functional_blocks_found?: string[];
}

export interface FunctionProviderHints extends SuggestionProviderHints {
  state: "ok" | "no_project" | "outdated_parser" | "no_functions";
  parser_version?: string;
  // ids of function types, eg. "FT-6"
  function_types_found?: string[];
}

export interface ExistingConfigProviderHints extends SuggestionProviderHints {
  state: "ok" | "no_project" | "no_ui_entities";
}

export interface EntitySuggestionProviderHints {
  // suggestions from functional block semantics of the project
  fb?: FunctionalBlockProviderHints;
  // suggestions from the building functions of the project - grouped by their space;
  // added by https://github.com/home-assistant/core/pull/192342
  fn?: FunctionProviderHints;
  // suggestions for channels wired like an existing entity;
  // `metadata.template_entity_ids` of its suggestions maps each of their
  // platforms to that entity - or to null
  cfg?: ExistingConfigProviderHints;
  // providers this panel doesn't know yet are listed generically
  [providerId: string]: SuggestionProviderHints | undefined;
}

export interface EntitySuggestionsResult {
  suggestions: EntitySuggestion[];
  // key: provider id - backends may have fewer or more providers than known here
  providers: EntitySuggestionProviderHints;
}

export interface GroupMonitorInfoData {
  project_loaded: boolean;
  recent_telegrams: TelegramDict[];
  telegram_store_status?: TelegramStoreStatus;
}

// this has to match `TelegramDict` in the integrations `telegram.py`
export interface TelegramDict {
  data_secure?: boolean; // undefined for historic telegrams without this flag or unknown
  destination: string;
  destination_name: string;
  direction: string;
  dpt_main: number | null;
  dpt_sub: number | null;
  dpt_name: string | null;
  source: string;
  source_name: string;
  payload: number | number[] | null;
  telegramtype: string;
  timestamp: string; // ISO 8601 eg. "2023-06-21T22:28:45.446257+02:00" from `dt_util.as_local(dt_util.utcnow())`
  unit: string | null;
  value: string | number | boolean | unknown[] | Record<string, unknown> | null;
}

/** Response data of the `knx.read` action. Decoded with the DPT the loaded project assigns. */
export interface KnxReadResponse extends Pick<
  TelegramDict,
  "dpt_main" | "dpt_sub" | "dpt_name" | "payload" | "source" | "source_name" | "unit" | "value"
> {}

export interface TelegramQueryParameters {
  sources?: string[];
  destinations?: string[];
  telegram_types?: string[];
  directions?: string[];
  dpt_mains?: number[];
  start_time?: string; // ISO format
  end_time?: string; // ISO format
  delta_before_ms?: number;
  delta_after_ms?: number;
  limit?: number;
  offset?: number;
  order_descending?: boolean;
}

export interface TelegramQueryResult {
  telegrams: TelegramDict[];
  total_count: number;
  limit_reached: boolean;
}

export interface KNXProject {
  info: KNXProjectInfo;
  group_addresses: Record<string, GroupAddress>;
  group_ranges: Record<string, GroupRange>;
  devices: Record<string, Device>;
  communication_objects: Record<string, CommunicationObject>;
  // optional: not provided by projects stored with old xknxproject versions
  topology?: Record<string, KNXTopologyArea>; // keyed by area address
  locations?: Record<string, KNXSpace>; // keyed by space name
}

export interface KNXTopologyArea {
  name: string;
  description: string | null;
  lines: Record<string, KNXTopologyLine>; // keyed by line address within the area
}

export interface KNXTopologyLine {
  name: string;
  medium_type: string;
  description: string | null;
  devices: string[]; // individual addresses
}

export interface KNXSpace {
  type: string; // "Building" | "BuildingPart" | "Floor" | "Room" | "Corridor" | ...
  identifier: string;
  name: string;
  usage_id: string | null;
  usage_text: string;
  number: string;
  description: string;
  project_uid: number | null;
  devices: string[]; // individual addresses
  spaces: Record<string, KNXSpace>;
  functions: string[];
}

export interface GroupRange {
  name: string;
  address_start: number;
  address_end: number;
  comment: string;
  group_addresses: string[];
  group_ranges: Record<string, GroupRange>;
}

export interface GroupAddress {
  name: string;
  identifier: string;
  raw_address: number;
  address: string;
  project_uid: number;
  dpt: DPT | null;
  communication_object_ids: string[];
  description: string;
  comment: string;
}

export interface DPT {
  main: number;
  sub: number | null;
}

export interface Device {
  name: string;
  hardware_name: string;
  description: string;
  manufacturer_name: string;
  individual_address: string;
  application: string | null;
  project_uid: number | null;
  communication_object_ids: string[];
  channels: Record<string, Channel>; // id: Channel
}

export interface Channel {
  identifier: string;
  name: string;
}

export interface CommunicationObject {
  name: string;
  number: number;
  text: string;
  function_text: string;
  description: string;
  device_address: string;
  device_application: string | null;
  module: ModuleInstanceInfos | null;
  channel: string | null;
  dpts: DPT[];
  object_size: string;
  group_address_links: string[];
  flags: COFlags;
}

interface ModuleInstanceInfos {
  definition: string;
  root_number: number; // `Number` assigned by ComObject - without Module base object number added
}

export interface COFlags {
  read: boolean;
  write: boolean;
  communication: boolean;
  transmit: boolean;
  update: boolean;
  readOnInit: boolean;
}
