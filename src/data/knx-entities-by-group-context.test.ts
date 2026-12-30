import { ContextEvent } from "@lit/context";
import { LitElement } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ExtEntityRegistryEntry } from "@ha/data/entity/entity_registry";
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
vi.mock("../services/websocket.service", () => ({ getEntitiesByGroup: vi.fn() }));

const identifier = (
  entityId: string | null,
  options: Partial<Pick<KNXEntityIdentifier, "ui" | "disabled">> = {},
): KNXEntityIdentifier => ({
  entity_id: entityId,
  platform: entityId?.split(".")[0] ?? "switch",
  unique_id: `unique_id_of_${entityId}`,
  ui: true,
  disabled: false,
  ...options,
});

const registryEntry = (
  entityId: string,
  options: Partial<Pick<ExtEntityRegistryEntry, "disabled_by">> = {},
): ExtEntityRegistryEntry =>
  ({
    entity_id: entityId,
    platform: "knx",
    disabled_by: null,
    ...options,
  }) as ExtEntityRegistryEntry;

describe("mapEntitiesByGroup", () => {
  it("passes the entity id and the ui and disabled flags through", () => {
    const result = mapEntitiesByGroup({
      "1/2/3": [
        identifier("switch.yaml", { ui: false }),
        identifier("light.disabled", { disabled: true }),
      ],
    });

    expect(result).toEqual({
      "1/2/3": [
        { entity_id: "light.disabled", ui: true, disabled: true },
        { entity_id: "switch.yaml", ui: false, disabled: false },
      ],
    });
  });

  it("lists UI entities before YAML entities, each sorted by entity id", () => {
    const result = mapEntitiesByGroup({
      "1/2/3": [
        identifier("switch.yaml", { ui: false }),
        identifier("light.b"),
        identifier("light.a"),
      ],
    });

    expect(result["1/2/3"].map((entity) => entity.entity_id)).toEqual([
      "light.a",
      "light.b",
      "switch.yaml",
    ]);
  });

  it("drops an entity without an entity id", () => {
    const result = mapEntitiesByGroup({ "1/2/3": [identifier(null), identifier("light.a")] });

    expect(result["1/2/3"].map((entity) => entity.entity_id)).toEqual(["light.a"]);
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

  /** A panel whose backend reports the given entities, with a consumer of the context. */
  const openPanel = async (entitiesByGroup = backendAnswer) => {
    vi.mocked(getEntitiesByGroup).mockResolvedValue(entitiesByGroup);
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

  const backendAnswer = {
    "1/2/3": [identifier("switch.outlet")],
    "1/2/4": [identifier("light.kitchen", { ui: false }), identifier("switch.outlet")],
  };

  const entries: RegistryEntries = {
    "switch.outlet": registryEntry("switch.outlet"),
    "light.kitchen": registryEntry("light.kitchen"),
  };

  afterEach(() => {
    document.body.replaceChildren();
    registrySubscriptions.length = 0;
    vi.mocked(getEntitiesByGroup).mockReset();
  });

  it("follows the registry entries of the entities the backend reports", async () => {
    const { value } = await openPanel();

    expect(registrySubscriptions.map(({ entityIds }) => entityIds)).toEqual([
      ["light.kitchen", "switch.outlet"],
    ]);
    // loading until the registry entries arrived
    expect(value()).toMatchObject({ loading: true, entities: [] });

    answer(entries);
    expect(value()).toMatchObject({ loading: false, error: null });
    expect(value().entities.map((entry) => entry.entity_id)).toEqual([
      "switch.outlet",
      "light.kitchen",
    ]);
    expect(value().groups).toEqual({
      "1/2/3": [{ entity_id: "switch.outlet", ui: true, disabled: false }],
      "1/2/4": [
        { entity_id: "switch.outlet", ui: true, disabled: false },
        { entity_id: "light.kitchen", ui: false, disabled: false },
      ],
    });
  });

  it("applies changed registry entries", async () => {
    const { value } = await openPanel();
    answer(entries);

    const disabled = { ...entries["switch.outlet"]!, disabled_by: "user" as const };
    answer({ ...entries, "switch.outlet": disabled });
    expect(value().entities).toContain(disabled);
    expect(vi.mocked(getEntitiesByGroup)).toHaveBeenCalledTimes(1);
    expect(registrySubscriptions).toHaveLength(1);
  });

  it("follows a renamed entity under its new id", async () => {
    const { value, values } = await openPanel();
    answer(entries);
    const loadingStates = values.filter((item) => item?.loading).length;

    // Home Assistant reports the old id only, the backend knows the new one
    vi.mocked(getEntitiesByGroup).mockResolvedValue({
      "1/2/3": [identifier("switch.socket")],
      "1/2/4": [identifier("light.kitchen", { ui: false }), identifier("switch.socket")],
    });
    answer({ ...entries, "switch.outlet": null });
    await settled();

    const [first, second] = registrySubscriptions;
    expect(first.ended).toBe(true);
    expect(second.entityIds).toEqual(["light.kitchen", "switch.socket"]);
    expect(value().groups["1/2/3"]).toEqual([
      { entity_id: "switch.socket", ui: true, disabled: false },
    ]);

    // an answer of the subscription that was replaced
    answer(entries, first);
    expect(value().entities.map((entry) => entry.entity_id)).toEqual(["light.kitchen"]);

    answer({
      "light.kitchen": entries["light.kitchen"],
      "switch.socket": registryEntry("switch.socket"),
    });
    expect(value().entities.map((entry) => entry.entity_id)).toEqual([
      "light.kitchen",
      "switch.socket",
    ]);
    // the list is not replaced by a loading screen meanwhile
    expect(values.filter((item) => item?.loading)).toHaveLength(loadingStates);
  });

  it("drops a removed entity", async () => {
    const { value } = await openPanel();
    answer(entries);

    vi.mocked(getEntitiesByGroup).mockResolvedValue({
      "1/2/3": [],
      "1/2/4": [identifier("light.kitchen", { ui: false })],
    });
    answer({ ...entries, "switch.outlet": null });
    await settled();

    expect(value().groups).toEqual({
      "1/2/3": [],
      "1/2/4": [{ entity_id: "light.kitchen", ui: false, disabled: false }],
    });
    expect(registrySubscriptions[1].entityIds).toEqual(["light.kitchen"]);
  });

  it("asks the backend once for an entity that lost its entry", async () => {
    await openPanel();
    answer(entries);
    // the backend still reports the entity
    answer({ ...entries, "switch.outlet": null });
    await settled();
    answer({ ...entries, "switch.outlet": null });
    await settled();

    expect(vi.mocked(getEntitiesByGroup)).toHaveBeenCalledTimes(2);
    expect(registrySubscriptions).toHaveLength(1);
  });

  it("keeps the entities when asking the backend again fails", async () => {
    const { value } = await openPanel();
    answer(entries);

    vi.mocked(getEntitiesByGroup).mockRejectedValue(new Error("timeout"));
    answer({ ...entries, "switch.outlet": null });
    await settled();

    expect(value()).toMatchObject({ loading: false, error: null });
    expect(value().groups["1/2/3"]).toHaveLength(1);
  });

  it("keeps the subscription when a reload finds the same entities", async () => {
    const { value } = await openPanel();
    answer(entries);

    vi.mocked(getEntitiesByGroup).mockResolvedValue({
      "5/5/5": [identifier("switch.outlet"), identifier("light.kitchen")],
    });
    await value().reload();
    expect(registrySubscriptions).toHaveLength(1);
    expect(value()).toMatchObject({ loading: false });
    expect(Object.keys(value().groups)).toEqual(["5/5/5"]);
  });

  it("loads the registry entries of a created entity on reload", async () => {
    const { value } = await openPanel();
    answer(entries);

    vi.mocked(getEntitiesByGroup).mockResolvedValue({
      ...backendAnswer,
      "1/2/5": [identifier("cover.blind")],
    });
    await value().reload();
    expect(registrySubscriptions[0].ended).toBe(true);
    expect(registrySubscriptions[1].entityIds).toContain("cover.blind");
    // the entities listed before stay until the new entries arrived
    expect(value()).toMatchObject({ loading: true });
    expect(value().entities).toHaveLength(2);

    answer({ ...entries, "cover.blind": registryEntry("cover.blind") });
    expect(value().loading).toBe(false);
    expect(value().entities).toHaveLength(3);
  });

  it("ends the subscription when the panel is removed", async () => {
    const { host } = await openPanel();
    answer(entries);
    host.remove();
    await settled();
    expect(registrySubscriptions[0].ended).toBe(true);
  });

  it("reports an error of the backend", async () => {
    vi.mocked(getEntitiesByGroup).mockRejectedValue(new Error("unknown command"));
    const host = new ProviderHost();
    const provider = new KnxEntitiesByGroupContextProvider(host);
    document.body.append(host);
    provider.update({ callWS: vi.fn(), connection: {} } as unknown as HomeAssistant);
    const values: (EntitiesByGroupContextValue | null)[] = [];
    const consumer = document.createElement("div");
    host.append(consumer);
    consumer.dispatchEvent(
      new ContextEvent(entitiesByGroupContext, consumer, (value) => values.push(value), true),
    );
    await settled();
    expect(values[values.length - 1]).toMatchObject({ loading: false, error: "unknown command" });
    expect(registrySubscriptions).toHaveLength(0);
  });
});
