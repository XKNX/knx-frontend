import type { HomeAssistant } from "@ha/types";
import type { DeviceRegistryEntry } from "@ha/data/device/device_registry";
import type {
  CreateEntityData,
  CreateEntityResult,
  UpdateEntityData,
  DeviceCreateData,
  TimeServerData,
  ExposeConfigData,
  ExposeResult,
} from "../types/entity_data";
import type { PlatformSchema, SelectorSchema } from "../types/schema";
import type {
  TelegramDict,
  KNXProject,
  EntitySuggestionsResult,
  GroupMonitorInfoData,
  ProjectArea,
  KNXBaseData,
  KNXEntityIdentifier,
  ExposeGroupAddress,
  TelegramQueryParameters,
  TelegramQueryResult,
} from "../types/websocket";

export const getKnxBaseData = (hass: Pick<HomeAssistant, "callWS">): Promise<KNXBaseData> =>
  hass.callWS({
    type: "knx/get_base_data",
  });

export const queryTelegrams = (
  hass: Pick<HomeAssistant, "callWS">,
  params: TelegramQueryParameters,
): Promise<TelegramQueryResult> =>
  hass.callWS({
    type: "knx/query_telegrams",
    ...params,
  });

export const processProjectFile = (
  hass: Pick<HomeAssistant, "callWS">,
  file_id: string,
  password: string,
): Promise<void> =>
  hass.callWS({
    type: "knx/project_file_process",
    file_id: file_id,
    password: password,
  });

export const removeProjectFile = (hass: Pick<HomeAssistant, "callWS">): Promise<void> =>
  hass.callWS({
    type: "knx/project_file_remove",
  });

export const getGroupMonitorInfo = (
  hass: Pick<HomeAssistant, "callWS">,
): Promise<GroupMonitorInfoData> =>
  hass.callWS({
    type: "knx/group_monitor_info",
  });

export const getGroupTelegrams = (
  hass: Pick<HomeAssistant, "callWS">,
): Promise<Record<string, TelegramDict>> =>
  hass.callWS({
    type: "knx/group_telegrams",
  });

export const subscribeKnxTelegrams = (
  hass: Pick<HomeAssistant, "connection">,
  callback: (telegram: TelegramDict) => void,
) =>
  hass.connection.subscribeMessage<TelegramDict>(callback, {
    type: "knx/subscribe_telegrams",
  });

export const getKnxProject = (hass: Pick<HomeAssistant, "callWS">): Promise<KNXProject | null> =>
  hass.callWS({
    type: "knx/get_knx_project",
  });

export const getEntitySuggestions = (
  hass: Pick<HomeAssistant, "callWS">,
): Promise<EntitySuggestionsResult> =>
  hass.callWS({
    type: "knx/get_entity_suggestions",
  });

/** Areas of the ETS building structure, in project order - fails on backends without it. */
export const getSuggestedAreas = (hass: Pick<HomeAssistant, "callWS">): Promise<ProjectArea[]> =>
  hass.callWS({
    type: "knx/get_suggested_areas",
  });

/**
 * Entity store calls.
 */
/** Backends before the `registry` schema send the `knx` schema as a plain list. */
export const normalizePlatformSchema = (
  schema: PlatformSchema | SelectorSchema[],
): PlatformSchema => (Array.isArray(schema) ? { knx: schema } : schema);

export const getSchema = (
  hass: Pick<HomeAssistant, "callWS">,
  platform: string,
): Promise<PlatformSchema> =>
  hass
    .callWS<PlatformSchema | SelectorSchema[]>({
      type: "knx/get_schema",
      platform,
    })
    .then(normalizePlatformSchema);

export const validateEntity = (
  hass: Pick<HomeAssistant, "callWS">,
  entityData: CreateEntityData | UpdateEntityData,
): Promise<CreateEntityResult> =>
  // CreateEntityResult.entity_id will be null when only validating
  hass.callWS({
    type: "knx/validate_entity",
    ...entityData,
  });

export const createEntity = (
  hass: Pick<HomeAssistant, "callWS">,
  entityData: CreateEntityData,
): Promise<CreateEntityResult> =>
  hass.callWS({
    type: "knx/create_entity",
    ...entityData,
  });

export const updateEntity = (
  hass: Pick<HomeAssistant, "callWS">,
  entityData: UpdateEntityData,
): Promise<CreateEntityResult> =>
  // CreateEntityResult.entity_id will be null when updating
  hass.callWS({
    type: "knx/update_entity",
    ...entityData,
  });

export const deleteEntity = (hass: Pick<HomeAssistant, "callWS">, entityId: string) =>
  hass.callWS({
    type: "knx/delete_entity",
    entity_id: entityId,
  });

export const getEntityConfig = (
  hass: Pick<HomeAssistant, "callWS">,
  entityId: string,
): Promise<CreateEntityData> =>
  hass.callWS({
    type: "knx/get_entity_config",
    entity_id: entityId,
  });

export const getEntitiesByGroup = (
  hass: Pick<HomeAssistant, "callWS">,
): Promise<Record<string, KNXEntityIdentifier[]>> =>
  hass.callWS({
    type: "knx/get_entities_by_group",
  });

export const createDevice = (
  hass: Pick<HomeAssistant, "callWS">,
  deviceData: DeviceCreateData,
): Promise<DeviceRegistryEntry> =>
  hass.callWS({
    type: "knx/create_device",
    ...deviceData,
  });

//
// Expose store calls
//

export const getExposeGroups = (
  hass: Pick<HomeAssistant, "callWS">,
): Promise<Record<string, ExposeGroupAddress[]>> =>
  hass.callWS({
    type: "knx/get_expose_groups",
  });

export const getExposeConfig = (
  hass: Pick<HomeAssistant, "callWS">,
  entityId: string,
): Promise<ExposeConfigData> =>
  hass.callWS({
    type: "knx/get_expose_config",
    entity_id: entityId,
  });

export const validateExposeConfig = (
  hass: Pick<HomeAssistant, "callWS">,
  entity_id: string,
  data: ExposeConfigData,
): Promise<ExposeResult> =>
  hass.callWS({
    type: "knx/validate_expose",
    entity_id,
    data,
  });

export const updateExpose = (
  hass: Pick<HomeAssistant, "callWS">,
  entity_id: string,
  data: ExposeConfigData,
): Promise<ExposeResult> =>
  hass.callWS({
    type: "knx/update_expose",
    entity_id,
    data,
  });

export const deleteExpose = (hass: Pick<HomeAssistant, "callWS">, entityId: string) =>
  hass.callWS({
    type: "knx/delete_expose",
    entity_id: entityId,
  });

//
// Time server calls
//
export const getTimeServerConfig = (hass: Pick<HomeAssistant, "callWS">): Promise<TimeServerData> =>
  hass.callWS({
    type: "knx/get_time_server_config",
  });

export const updateTimeServerConfig = (
  hass: Pick<HomeAssistant, "callWS">,
  timeServerData: TimeServerData,
): Promise<CreateEntityResult> =>
  // CreateEntityResult.entity_id will be null
  hass.callWS({
    type: "knx/update_time_server_config",
    config: timeServerData,
  });
