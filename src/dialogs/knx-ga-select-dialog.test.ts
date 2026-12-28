import { afterEach, describe, expect, it, vi } from "vitest";
import { ContextProvider } from "@lit/context";

import { internationalizationContext } from "@ha/data/context";
import type { GroupAddressUsageMap } from "../data/knx-group-address-usage-context";
import type { GroupAddress, KNXProject } from "../types/websocket";

import { KnxGaSelectDialog } from "./knx-ga-select-dialog";

// HA elements are not needed to check the rendered rows - keep them plain elements.
vi.mock("@ha/components/ha-dialog", () => ({}));
vi.mock("@ha/components/ha-button", () => ({}));
vi.mock("@ha/components/ha-dialog-footer", () => ({}));
vi.mock("@ha/components/ha-svg-icon", () => ({}));
vi.mock("@ha/components/item/ha-list-item-button", () => ({}));
vi.mock("@ha/components/list/ha-list-base", () => ({}));
vi.mock("@ha/components/input/ha-input-search", () => ({}));

const groupAddress = (address: string, name: string, raw_address: number): GroupAddress =>
  ({ address, name, raw_address }) as unknown as GroupAddress;

const GROUP_ADDRESSES = [
  groupAddress("1/0/1", "Kitchen", 1),
  groupAddress("1/0/2", "Hallway", 2),
  groupAddress("1/0/3", "Central", 3),
  groupAddress("1/0/4", "Outdoor", 4),
];

const PROJECT = {
  group_ranges: {
    "1": { name: "Lights", group_addresses: GROUP_ADDRESSES.map((ga) => ga.address) },
  },
} as unknown as KNXProject;

const entity = (entity_id: string) => ({ entity_id, ui: true, disabled: false });
const expose = (entity_id: string) => ({ entity_id, ui: true });

const USAGE: GroupAddressUsageMap = {
  "1/0/1": { entities: [entity("light.kitchen")], exposes: [expose("sensor.kitchen")] },
  "1/0/3": {
    entities: [entity("light.kitchen"), entity("light.hallway"), entity("light.bath")],
    exposes: [expose("switch.all"), expose("switch.central")],
  },
  "1/0/4": { entities: [], exposes: [expose("sensor.outdoor")] },
};

const translations: Record<string, string> = {
  "component.knx.config_panel.entities.create._.knx.knx_group_address.used_by": "Used by",
  "component.knx.config_panel.expose.title": "Expose",
  "component.knx.config_panel.common.exposes_count": "{count} exposes",
  "ui.components.target-picker.entities_count": "{count} entities",
};

const localize = (key: string, values?: Record<string, unknown>) =>
  (translations[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => String(values?.[name]));

const createDialog = async (groupAddressUsage?: GroupAddressUsageMap) => {
  const host = document.createElement("div");
  new ContextProvider(host, {
    context: internationalizationContext,
    initialValue: { localize } as any,
  });
  document.body.appendChild(host);
  const onClose = vi.fn();
  const dialog = new KnxGaSelectDialog();
  dialog.params = { groupAddresses: GROUP_ADDRESSES, groupAddressUsage, onClose };
  (dialog as any)._projectData = PROJECT;
  host.appendChild(dialog);
  await dialog.updateComplete;

  const root = dialog.shadowRoot!;
  const row = (address: string) =>
    root.querySelector<HTMLElement>(`ha-list-item-button[value="${address}"]`)!;
  const users = (address: string) =>
    [...row(address).querySelectorAll(".ga-used-by .user")].map((user) => user.textContent);
  return { dialog, root, onClose, row, users };
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("knx-ga-select-dialog", () => {
  describe("group address usage", () => {
    it("names a single entity and a single expose", async () => {
      const { row, users } = await createDialog(USAGE);

      expect(row("1/0/1").querySelector(".used-by-label")!.textContent).toBe("Used by");
      expect(users("1/0/1")).toEqual(["light.kitchen", "Expose: sensor.kitchen"]);
      expect(users("1/0/4")).toEqual(["Expose: sensor.outdoor"]);
    });

    it("counts several users and lists them in the tooltip", async () => {
      const { row, users } = await createDialog(USAGE);

      expect(users("1/0/3")).toEqual(["3 entities", "2 exposes"]);
      expect(row("1/0/3").getAttribute("title")).toBe(
        "light.kitchen\nlight.hallway\nlight.bath\nExpose: switch.all\nExpose: switch.central",
      );
    });

    it("has no interactive elements inside of a row", async () => {
      const { row } = await createDialog(USAGE);

      expect(row("1/0/3").querySelector("a, button, ha-dropdown, [tabindex]")).toBeNull();
    });

    it("shows nothing for an unused address", async () => {
      const { row } = await createDialog({ ...USAGE, "1/0/2": { entities: [], exposes: [] } });

      expect(row("1/0/2").querySelector(".ga-used-by")).toBeNull();
      expect((await createDialog(USAGE)).row("1/0/2").querySelector(".ga-used-by")).toBeNull();
    });

    it("shows nothing where no usage is provided", async () => {
      const { root } = await createDialog();

      expect(root.querySelectorAll("ha-list-item-button")).toHaveLength(GROUP_ADDRESSES.length);
      expect(root.querySelector(".ga-used-by")).toBeNull();
      expect(root.querySelector("[title]")).toBeNull();
    });
  });

  describe("selecting a used address", () => {
    it("selects on click and confirms with OK", async () => {
      const { dialog, root, onClose, row } = await createDialog(USAGE);

      row("1/0/1").querySelector<HTMLElement>(".ga-used-by")!.click();
      await dialog.updateComplete;

      expect(row("1/0/1").querySelector(".ga-row")!.classList.contains("selected")).toBe(true);
      expect(onClose).not.toHaveBeenCalled();

      root.querySelector<HTMLElement>('[slot="primaryAction"]')!.click();
      expect(onClose).toHaveBeenCalledExactlyOnceWith("1/0/1");
    });

    it.each([
      ["double click", new MouseEvent("dblclick", { bubbles: true })],
      ["Enter", new KeyboardEvent("keydown", { key: "Enter", bubbles: true })],
    ])("confirms on %s", async (_name, event) => {
      const { onClose, row } = await createDialog(USAGE);

      row("1/0/1").querySelector(".ga-used-by")!.dispatchEvent(event);

      expect(onClose).toHaveBeenCalledExactlyOnceWith("1/0/1");
    });
  });

  it("keeps the usage of addresses found by the search", async () => {
    const { dialog, root, users } = await createDialog(USAGE);

    const search = root.querySelector("ha-input-search") as HTMLElement & { value: string };
    search.value = "kitch";
    search.dispatchEvent(new Event("input"));
    await dialog.updateComplete;

    expect(root.querySelectorAll("ha-list-item-button")).toHaveLength(1);
    expect(users("1/0/1")).toEqual(["light.kitchen", "Expose: sensor.kitchen"]);
  });
});
