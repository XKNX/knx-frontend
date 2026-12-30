import type { HomeAssistantApi, HomeAssistantConnection } from "@ha/types";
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

export const getKnxBaseData = (api: Pick<HomeAssistantApi, "callWS">): Promise<KNXBaseData> =>
  api.callWS({
    type: "knx/get_base_data",
  });

export const queryTelegrams = (
  api: Pick<HomeAssistantApi, "callWS">,
  params: TelegramQueryParameters,
): Promise<TelegramQueryResult> =>
  api.callWS({
    type: "knx/query_telegrams",
    ...params,
  });

export const processProjectFile = (
  api: Pick<HomeAssistantApi, "callWS">,
  file_id: string,
  password: string,
): Promise<void> =>
  api.callWS({
    type: "knx/project_file_process",
    file_id: file_id,
    password: password,
  });

export const removeProjectFile = (api: Pick<HomeAssistantApi, "callWS">): Promise<void> =>
  api.callWS({
    type: "knx/project_file_remove",
  });

export const getGroupMonitorInfo = (
  api: Pick<HomeAssistantApi, "callWS">,
): Promise<GroupMonitorInfoData> =>
  api.callWS({
    type: "knx/group_monitor_info",
  });

export const getGroupTelegrams = (
  api: Pick<HomeAssistantApi, "callWS">,
): Promise<Record<string, TelegramDict>> =>
  api.callWS({
    type: "knx/group_telegrams",
  });

export const subscribeKnxTelegrams = (
  haConnection: Pick<HomeAssistantConnection, "connection">,
  callback: (telegram: TelegramDict) => void,
) =>
  haConnection.connection.subscribeMessage<TelegramDict>(callback, {
    type: "knx/subscribe_telegrams",
  });

export const getKnxProject = (api: Pick<HomeAssistantApi, "callWS">): Promise<KNXProject | null> =>
  api.callWS({
    type: "knx/get_knx_project",
  });

export const getEntitySuggestions = (
  api: Pick<HomeAssistantApi, "callWS">,
): Promise<EntitySuggestionsResult> =>
  api.callWS({
    type: "knx/get_entity_suggestions",
  });

/** Areas of the ETS building structure, in project order - fails on backends without it. */
export const getSuggestedAreas = (api: Pick<HomeAssistantApi, "callWS">): Promise<ProjectArea[]> =>
  api.callWS({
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
  api: Pick<HomeAssistantApi, "callWS">,
  platform: string,
): Promise<PlatformSchema> =>
  api
    .callWS<PlatformSchema | SelectorSchema[]>({
      type: "knx/get_schema",
      platform,
    })
    .then(normalizePlatformSchema);

export const validateEntity = (
  api: Pick<HomeAssistantApi, "callWS">,
  entityData: CreateEntityData | UpdateEntityData,
): Promise<CreateEntityResult> =>
  // CreateEntityResult.entity_id will be null when only validating
  api.callWS({
    type: "knx/validate_entity",
    ...entityData,
  });

export const createEntity = (
  api: Pick<HomeAssistantApi, "callWS">,
  entityData: CreateEntityData,
): Promise<CreateEntityResult> =>
  api.callWS({
    type: "knx/create_entity",
    ...entityData,
  });

export const updateEntity = (
  api: Pick<HomeAssistantApi, "callWS">,
  entityData: UpdateEntityData,
): Promise<CreateEntityResult> =>
  // CreateEntityResult.entity_id will be null when updating
  api.callWS({
    type: "knx/update_entity",
    ...entityData,
  });

export const deleteEntity = (api: Pick<HomeAssistantApi, "callWS">, entityId: string) =>
  api.callWS({
    type: "knx/delete_entity",
    entity_id: entityId,
  });

export const getEntityConfig = (
  api: Pick<HomeAssistantApi, "callWS">,
  entityId: string,
): Promise<CreateEntityData> =>
  api.callWS({
    type: "knx/get_entity_config",
    entity_id: entityId,
  });

export const getEntitiesByGroup = (
  api: Pick<HomeAssistantApi, "callWS">,
): Promise<Record<string, KNXEntityIdentifier[]>> =>
  api.callWS({
    type: "knx/get_entities_by_group",
  });

export const createDevice = (
  api: Pick<HomeAssistantApi, "callWS">,
  deviceData: DeviceCreateData,
): Promise<DeviceRegistryEntry> =>
  api.callWS({
    type: "knx/create_device",
    ...deviceData,
  });

//
// Expose store calls
//

export const getExposeGroups = (
  api: Pick<HomeAssistantApi, "callWS">,
): Promise<Record<string, ExposeGroupAddress[]>> =>
  api.callWS({
    type: "knx/get_expose_groups",
  });

export const getExposeConfig = (
  api: Pick<HomeAssistantApi, "callWS">,
  entityId: string,
): Promise<ExposeConfigData> =>
  api.callWS({
    type: "knx/get_expose_config",
    entity_id: entityId,
  });

export const validateExposeConfig = (
  api: Pick<HomeAssistantApi, "callWS">,
  entity_id: string,
  data: ExposeConfigData,
): Promise<ExposeResult> =>
  api.callWS({
    type: "knx/validate_expose",
    entity_id,
    data,
  });

export const updateExpose = (
  api: Pick<HomeAssistantApi, "callWS">,
  entity_id: string,
  data: ExposeConfigData,
): Promise<ExposeResult> =>
  api.callWS({
    type: "knx/update_expose",
    entity_id,
    data,
  });

export const deleteExpose = (api: Pick<HomeAssistantApi, "callWS">, entityId: string) =>
  api.callWS({
    type: "knx/delete_expose",
    entity_id: entityId,
  });

//
// Time server calls
//
export const getTimeServerConfig = (
  api: Pick<HomeAssistantApi, "callWS">,
): Promise<TimeServerData> =>
  api.callWS({
    type: "knx/get_time_server_config",
  });

export const updateTimeServerConfig = (
  api: Pick<HomeAssistantApi, "callWS">,
  timeServerData: TimeServerData,
): Promise<CreateEntityResult> =>
  // CreateEntityResult.entity_id will be null
  api.callWS({
    type: "knx/update_time_server_config",
    config: timeServerData,
  });
