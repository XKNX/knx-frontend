export type EntityCategory = "config" | "diagnostic";

export type SupportedPlatform = string;

export interface GASchema {
  write?: string | null; // may be null from backend if optional as it defaults to None
  state?: string | null; // may be null from backend if optional as it defaults to None
  passive?: string[]; // should never be null as it is removed if empty
  dpt?: string;
}

export interface BaseEntityData {
  device_info: string | null;
  entity_category: EntityCategory | null;
  name: string;
}

export interface EntityData {
  entity: BaseEntityData;
  knx: Record<string, unknown>;
}

export interface CreateEntityData {
  platform: SupportedPlatform;
  data: EntityData;
  // applied once to the registry entry of a new entity - added by
  // https://github.com/home-assistant/core/pull/195147
  registry?: EntityRegistryOptions;
}

export interface EntityRegistryOptions {
  // only one of both - an existing area, or the area of a space of the project to get or create
  area_id?: string;
  area_from_space?: string;
}

export interface UpdateEntityData extends CreateEntityData {
  entity_id: string;
}

export interface DeviceCreateData {
  name: string;
  area_id?: string;
}

// #################
// Validation result
// #################

export interface ErrorDescription {
  path: string[] | null;
  message: string;
  code: string | null;
  translation_key?: string | null;
  placeholders?: Record<string, unknown>;
  context?: Record<string, unknown>;
  secret?: boolean;
}

export type CreateEntityResult =
  | {
      success: true;
      entity_id: string | null;
    }
  | {
      success: false;
      error_base: string;
      errors: ErrorDescription[];
    };

export interface TimeServerData {
  time?: GASchema; // only `write` will be used
  date?: GASchema;
  datetime?: GASchema;
}

// #################
// Expose config
// #################

export interface ExposeOption {
  ga: GASchema;
  attribute?: string;
  default?: boolean | string | number;
  value_template?: string;
  cooldown?: number;
  send_on_init?: boolean;
  periodic_send?: number;
  respond_to_read?: boolean;
  write_back?: boolean;
  source_whitelist?: string[]; // KNX individual addresses, e.g. "1.1.5"
}

export interface ExposeConfigData {
  options: ExposeOption[];
  notes?: string;
}

export type ExposeResult =
  { success: true } | { success: false; error_base: string; errors: ErrorDescription[] };
