import { ContextEvent } from "@lit/context";
import { LitElement } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { EntityRegistryEntry, ExtEntityRegistryEntry } from "@ha/data/entity/entity_registry";
import { findRelated } from "@ha/data/search";
import type { HomeAssistant } from "@ha/types";

import { getEntitiesByGroup } from "../services/websocket.service";
import type { KNXEntityIdentifier } from "../types/websocket";

import {
  entitiesByGroupContext,
  KnxEntitiesByGroupContextProvider,
  mapEntitiesByGroup,
} from "./knx-entities-by-group-context";
import type { EntitiesByGroupContextValue } from "./knx-entities-by-group-context";

type RegistryEntries = Record<string, ExtEntityRegistryEntry | null>;

// the subscriptions to registry entries, with the entities each one follows
const registrySubscriptions = vi.hoisted(
  () =>
    [] as {
      entityIds: string[];
      onChange: (entries: RegistryEntries) => void;
      ended: boolean;
    }[],
);
vi.mock("@ha/data/entity/entity_registry", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  subscribeEntityRegistryEntries: async (
    _connection: unknown,
    request: { entity_ids: string[] },
    onChange: (entries: RegistryEntries) => void,
  ) => {
    const subscription = { entityIds: request.entity_ids, onChange, ended: false };
    registrySubscriptions.push(subscription);
    return () => {
      subscription.ended = true;
    };
  },
}));
vi.mock("@ha/data/search", () => ({ findRelated: vi.fn() }));
vi.mock("../services/websocket.service", () => ({ getEntitiesByGroup: vi.fn() }));

const identifier = (
  platform: string,
  uniqueId: string,
  options: Partial<Pick<KNXEntityIdentifier, "ui" | "disabled">> = {},
): KNXEntityIdentifier => ({
  platform,
  unique_id: uniqueId,
  ui: true,
  disabled: false,
  ...options,
});

const registryEntry = (
  entityId: string,
  uniqueId: string,
  options: Partial<Pick<EntityRegistryEntry, "platform" | "disabled_by">> = {},
): EntityRegistryEntry =>
  ({
    entity_id: entityId,
    unique_id: uniqueId,
    platform: "knx",
    disabled_by: null,
    ...options,
  }) as EntityRegistryEntry;

describe("mapEntitiesByGroup", () => {
  it("resolves identifiers to entity ids through the registry", () => {
    const result = mapEntitiesByGroup({ "1/2/3": [identifier("switch", "knx_es_1")] }, [
      registryEntry("switch.renamed", "knx_es_1"),
    ]);

    expect(result).toEqual({
      "1/2/3": [{ entity_id: "switch.renamed", ui: true, disabled: false }],
    });
  });

  it("passes the ui and disabled flags through", () => {
    const result = mapEntitiesByGroup(
      {
        "1/2/3": [
          identifier("switch", "1/2/3", { ui: false }),
          identifier("light", "knx_es_1", { disabled: true }),
        ],
      },
      [registryEntry("switch.yaml", "1/2/3"), registryEntry("light.disabled", "knx_es_1")],
    );

    expect(result["1/2/3"]).toEqual([
      { entity_id: "light.disabled", ui: true, disabled: true },
      { entity_id: "switch.yaml", ui: false, disabled: false },
    ]);
  });

  it("treats a missing disabled flag of older backends as enabled", () => {
    const legacyIdentifier = { platform: "switch", unique_id: "knx_es_1", ui: true };
    const result = mapEntitiesByGroup({ "1/2/3": [legacyIdentifier as KNXEntityIdentifier] }, [
      registryEntry("switch.test", "knx_es_1"),
    ]);

    expect(result["1/2/3"]).toEqual([{ entity_id: "switch.test", ui: true, disabled: false }]);
  });

  it("lists UI entities before YAML entities, each sorted by entity id", () => {
    const result = mapEntitiesByGroup(
      {
        "1/2/3": [
          identifier("switch", "1/2/3", { ui: false }),
          identifier("light", "knx_es_b"),
          identifier("light", "knx_es_a"),
        ],
      },
      [
        registryEntry("switch.yaml", "1/2/3"),
        registryEntry("light.b", "knx_es_b"),
        registryEntry("light.a", "knx_es_a"),
      ],
    );

    expect(result["1/2/3"].map((entity) => entity.entity_id)).toEqual([
      "light.a",
      "light.b",
      "switch.yaml",
    ]);
  });

  it("matches on the entity domain and ignores other integrations", () => {
    const result = mapEntitiesByGroup({ "1/2/3": [identifier("switch", "shared_id")] }, [
      registryEntry("light.knx", "shared_id"),
      registryEntry("switch.other", "shared_id", { platform: "mqtt" }),
      registryEntry("switch.knx", "shared_id"),
    ]);

    expect(result["1/2/3"]).toEqual([{ entity_id: "switch.knx", ui: true, disabled: false }]);
  });

  it("drops identifiers without a registry entry", () => {
    const result = mapEntitiesByGroup({ "1/2/3": [identifier("switch", "unknown")] }, []);

    expect(result).toEqual({ "1/2/3": [] });
  });
});

class ProviderHost extends LitElement {}
customElements.define("test-entities-by-group-host", ProviderHost);

declare global {
  interface HTMLElementTagNameMap {
    "test-entities-by-group-host": ProviderHost;
  }
}

describe("KnxEntitiesByGroupContextProvider", () => {
  const settled = () =>
    new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

  /** A panel whose backend knows the given entities, with a consumer of the context. */
  const openPanel = async (knxEntityIds: string[]) => {
    vi.mocked(findRelated).mockResolvedValue({ entity: knxEntityIds });
    vi.mocked(getEntitiesByGroup).mockResolvedValue({
      "1/2/3": [identifier("switch", "knx_es_1")],
      "1/2/4": [identifier("light", "knx_es_2", { ui: false })],
    });
    const host = new ProviderHost();
    const provider = new KnxEntitiesByGroupContextProvider(host);
    const consumer = document.createElement("div");
    host.append(consumer);
    document.body.append(host);
    provider.update({ callWS: vi.fn(), connection: {} } as unknown as HomeAssistant);

    const values: (EntitiesByGroupContextValue | null)[] = [];
    consumer.dispatchEvent(
      new ContextEvent(entitiesByGroupContext, consumer, (value) => values.push(value), true),
    );
    await settled();
    return { host, value: () => values[values.length - 1]!, values };
  };

  const answer = (
    entries: RegistryEntries,
    subscription = registrySubscriptions[registrySubscriptions.length - 1],
  ) => subscription.onChange(entries);

  const entries: RegistryEntries = {
    "switch.outlet": registryEntry("switch.outlet", "knx_es_1") as ExtEntityRegistryEntry,
    "light.kitchen": registryEntry("light.kitchen", "knx_es_2") as ExtEntityRegistryEntry,
    // the entity of another integration on a KNX device
    "sensor.helper": registryEntry("sensor.helper", "knx_es_1", {
      platform: "template",
    }) as ExtEntityRegistryEntry,
  };

  afterEach(() => {
    document.body.replaceChildren();
    registrySubscriptions.length = 0;
    vi.mocked(findRelated).mockReset();
    vi.mocked(getEntitiesByGroup).mockReset();
  });

  it("follows the registry entries of the KNX entities only", async () => {
    const { value } = await openPanel(["switch.outlet", "sensor.helper", "light.kitchen"]);

    expect(vi.mocked(findRelated).mock.calls[0].slice(1)).toEqual(["integration", "knx"]);
    expect(registrySubscriptions.map(({ entityIds }) => entityIds)).toEqual([
      ["light.kitchen", "sensor.helper", "switch.outlet"],
    ]);
    // loading until the registry entries arrived
    expect(value()).toMatchObject({ loading: true, groups: {}, entities: [] });

    answer(entries);
    expect(value()).toMatchObject({ loading: false, error: null });
    expect(value().entities.map((entry) => entry.entity_id)).toEqual([
      "switch.outlet",
      "light.kitchen",
    ]);
    expect(value().groups).toEqual({
      "1/2/3": [{ entity_id: "switch.outlet", ui: true, disabled: false }],
      "1/2/4": [{ entity_id: "light.kitchen", ui: false, disabled: false }],
    });
  });

  it("applies changed registry entries", async () => {
    const { value } = await openPanel(["switch.outlet", "light.kitchen"]);
    answer(entries);

    const disabled = { ...entries["switch.outlet"]!, disabled_by: "user" as const };
    answer({ ...entries, "switch.outlet": disabled });
    expect(value().entities).toContain(disabled);
    expect(vi.mocked(findRelated)).toHaveBeenCalledTimes(1);
    expect(registrySubscriptions).toHaveLength(1);
  });

  it("follows a renamed entity under its new id", async () => {
    const { value, values } = await openPanel(["switch.outlet", "light.kitchen"]);
    answer(entries);
    const loadingStates = values.filter((item) => item?.loading).length;

    // Home Assistant reports the old id only
    vi.mocked(findRelated).mockResolvedValue({ entity: ["switch.socket", "light.kitchen"] });
    answer({ ...entries, "switch.outlet": null });
    await settled();

    const [first, second] = registrySubscriptions;
    expect(first.ended).toBe(true);
    expect(second.entityIds).toEqual(["light.kitchen", "switch.socket"]);

    // an answer of the subscription that was replaced
    answer(entries, first);
    expect(value().groups["1/2/3"]).toEqual([]);

    answer({
      "light.kitchen": entries["light.kitchen"],
      "switch.socket": registryEntry("switch.socket", "knx_es_1") as ExtEntityRegistryEntry,
    });
    expect(value().groups["1/2/3"]).toEqual([
      { entity_id: "switch.socket", ui: true, disabled: false },
    ]);
    // the list is not replaced by a loading screen meanwhile
    expect(values.filter((item) => item?.loading)).toHaveLength(loadingStates);
  });

  it("does not look up the entities again for one that never had an entry", async () => {
    await openPanel(["switch.outlet", "light.kitchen", "switch.unregistered"]);
    answer({ ...entries, "switch.unregistered": null });
    answer({ ...entries, "switch.unregistered": null });
    await settled();
    expect(vi.mocked(findRelated)).toHaveBeenCalledTimes(1);
  });

  it("keeps the subscription when a reload finds the same entities", async () => {
    const { value } = await openPanel(["switch.outlet", "light.kitchen"]);
    answer(entries);

    vi.mocked(getEntitiesByGroup).mockResolvedValue({
      "5/5/5": [identifier("switch", "knx_es_1")],
    });
    await value().reload();
    expect(registrySubscriptions).toHaveLength(1);
    expect(value()).toMatchObject({
      loading: false,
      groups: { "5/5/5": [{ entity_id: "switch.outlet", ui: true, disabled: false }] },
    });
  });

  it("loads the registry entries of a created entity on reload", async () => {
    const { value } = await openPanel(["switch.outlet", "light.kitchen"]);
    answer(entries);

    vi.mocked(findRelated).mockResolvedValue({
      entity: ["switch.outlet", "light.kitchen", "cover.blind"],
    });
    await value().reload();
    expect(registrySubscriptions[0].ended).toBe(true);
    expect(registrySubscriptions[1].entityIds).toContain("cover.blind");
    // the entities listed before stay until the new entries arrived
    expect(value()).toMatchObject({ loading: true });
    expect(value().entities).toHaveLength(2);

    answer({ ...entries, "cover.blind": registryEntry("cover.blind", "knx_es_3") as never });
    expect(value().loading).toBe(false);
    expect(value().entities).toHaveLength(3);
  });

  it("ends the subscription when the panel is removed", async () => {
    const { host } = await openPanel(["switch.outlet"]);
    answer(entries);
    host.remove();
    await settled();
    expect(registrySubscriptions[0].ended).toBe(true);
  });

  it("reports an error of the backend", async () => {
    vi.mocked(findRelated).mockRejectedValue(new Error("unknown command"));
    const host = new ProviderHost();
    const provider = new KnxEntitiesByGroupContextProvider(host);
    document.body.append(host);
    provider.update({ callWS: vi.fn(), connection: {} } as unknown as HomeAssistant);
    const values: (EntitiesByGroupContextValue | null)[] = [];
    const consumer = document.createElement("div");
    host.append(consumer);
    vi.mocked(getEntitiesByGroup).mockResolvedValue({});
    consumer.dispatchEvent(
      new ContextEvent(entitiesByGroupContext, consumer, (value) => values.push(value), true),
    );
    await settled();
    expect(values[values.length - 1]).toMatchObject({ loading: false, error: "unknown command" });
    expect(registrySubscriptions).toHaveLength(0);
  });
});
