import { afterEach, describe, expect, it, vi } from "vitest";
import { ContextProvider } from "@lit/context";

import { internationalizationContext } from "@ha/data/context";
import type { GroupAddressUsageMap } from "../data/knx-group-address-usage-context";
import type { GroupAddress, KNXProject } from "../types/websocket";

import type { GroupNode } from "./knx-ga-select-dialog";
import { KnxGaSelectDialog, FIRST_ROWS, limitGroupItems } from "./knx-ga-select-dialog";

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

const createDialog = async (
  groupAddressUsage?: GroupAddressUsageMap,
  groupAddresses = GROUP_ADDRESSES,
  project = PROJECT,
) => {
  const host = document.createElement("div");
  new ContextProvider(host, {
    context: internationalizationContext,
    initialValue: { localize } as any,
  });
  document.body.appendChild(host);
  const onClose = vi.fn();
  const dialog = new KnxGaSelectDialog();
  dialog.params = { groupAddresses, groupAddressUsage, onClose };
  (dialog as any)._projectData = project;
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

/** A project with more addresses in one range than the dialog renders at once. */
const manyAddresses = (count: number) => {
  const groupAddresses = Array.from({ length: count }, (_, i) =>
    groupAddress(`2/0/${i}`, `Address ${i}`, 4096 + i),
  );
  const project = {
    group_ranges: {
      "2": { name: "Many", group_addresses: groupAddresses.map((ga) => ga.address) },
    },
  } as unknown as KNXProject;
  return { groupAddresses, project };
};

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

  describe("rows of a large project", () => {
    const createLargeDialog = async (count: number) => {
      const { groupAddresses, project } = manyAddresses(count);
      const { dialog, root } = await createDialog(undefined, groupAddresses, project);
      const rows = () => root.querySelectorAll("ha-list-item-button");
      /** Lets the task adding the remaining rows run and waits for them to be rendered. */
      const remainingRows = async () => {
        await new Promise((resolve) => {
          setTimeout(resolve);
        });
        await dialog.updateComplete;
      };
      const search = async (value: string) => {
        const input = dialog.shadowRoot!.querySelector("ha-input-search") as HTMLElement & {
          value: string;
        };
        input.value = value;
        input.dispatchEvent(new Event("input"));
        await dialog.updateComplete;
      };
      return { dialog, rows, remainingRows, search };
    };

    it("renders the first rows when it opens and all others right after", async () => {
      const { rows, remainingRows } = await createLargeDialog(FIRST_ROWS * 5);

      expect(rows()).toHaveLength(FIRST_ROWS);

      await remainingRows();
      expect(rows()).toHaveLength(FIRST_ROWS * 5);
    });

    it("searches the addresses that are not rendered yet", async () => {
      const { rows, search } = await createLargeDialog(FIRST_ROWS * 3);
      const last = `2/0/${FIRST_ROWS * 3 - 1}`;

      await search(last);

      expect([...rows()].map((row) => row.getAttribute("value"))).toEqual([last]);
    });

    it("keeps all rows when the search changes", async () => {
      const { rows, remainingRows, search } = await createLargeDialog(FIRST_ROWS * 3);
      await remainingRows();

      await search("address");

      expect(rows()).toHaveLength(FIRST_ROWS * 3);
    });

    it("adds no rows after it is removed", async () => {
      const { dialog, rows, remainingRows } = await createLargeDialog(FIRST_ROWS * 3);

      dialog.remove();
      await remainingRows();

      expect(rows()).toHaveLength(FIRST_ROWS);
    });
  });

  describe("limitGroupItems", () => {
    const node = (title: string, count: number, childGroups: GroupNode[] = []): GroupNode => ({
      title,
      depth: 0,
      items: Array.from({ length: count }, (_, i) => groupAddress(`${title}/${i}`, title, i)),
      childGroups,
    });
    const addresses = (groups: GroupNode[]): string[] =>
      groups.flatMap((group) => [
        ...group.items.map((ga) => ga.address),
        ...addresses(group.childGroups),
      ]);
    const titles = (groups: GroupNode[]): string[] =>
      groups.flatMap((group) => [group.title, ...titles(group.childGroups)]);

    const GROUPS = [node("a", 2, [node("a1", 2), node("a2", 2)]), node("b", 0, [node("b1", 3)])];

    it("keeps everything within the limit", () => {
      const { groups, truncated } = limitGroupItems(GROUPS, 9);

      expect(truncated).toBe(false);
      expect(addresses(groups)).toEqual(addresses(GROUPS));
      expect(titles(groups)).toEqual(titles(GROUPS));
    });

    it("cuts in rendering order: a group's own addresses before its child groups", () => {
      const { groups, truncated } = limitGroupItems(GROUPS, 5);

      expect(truncated).toBe(true);
      expect(addresses(groups)).toEqual(["a/0", "a/1", "a1/0", "a1/1", "a2/0"]);
    });

    it("drops groups left without an address", () => {
      // "b" has no address of its own - its title must not show without one of "b1"
      expect(titles(limitGroupItems(GROUPS, 6).groups)).toEqual(["a", "a1", "a2"]);
      expect(titles(limitGroupItems(GROUPS, 7).groups)).toEqual(["a", "a1", "a2", "b", "b1"]);
    });
  });
});
