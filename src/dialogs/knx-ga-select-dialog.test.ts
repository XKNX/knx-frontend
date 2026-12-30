import { afterEach, describe, expect, it, vi } from "vitest";
import { ContextProvider } from "@lit/context";

import { internationalizationContext } from "@ha/data/context";
import type { GroupAddressUsageMap } from "../data/knx-group-address-usage-context";
import type { GroupAddress, KNXProject } from "../types/websocket";

import type { GroupNode } from "./knx-ga-select-dialog";
import { KnxGaSelectDialog, ROWS_PER_PAGE, limitGroupItems } from "./knx-ga-select-dialog";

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
  vi.unstubAllGlobals();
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

/** jsdom has no IntersectionObserver: `reachEnd` reports the observed element as visible. */
const stubIntersectionObserver = () => {
  const observers: { callback: IntersectionObserverCallback; targets: Element[] }[] = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      private _entry: (typeof observers)[number];

      constructor(callback: IntersectionObserverCallback) {
        this._entry = { callback, targets: [] };
        observers.push(this._entry);
      }

      observe(target: Element) {
        this._entry.targets.push(target);
      }

      disconnect() {
        this._entry.targets = [];
      }
    },
  );
  return {
    reachEnd: () =>
      observers.forEach(({ callback, targets }) => {
        if (targets.length) {
          callback(
            targets.map((target) => ({ target, isIntersecting: true })) as any,
            undefined as any,
          );
        }
      }),
  };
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
      return { dialog, rows };
    };

    it("renders the first rows only and the next ones when their end is reached", async () => {
      const { reachEnd } = stubIntersectionObserver();
      const { dialog, rows } = await createLargeDialog(ROWS_PER_PAGE * 2 + 10);

      expect(rows()).toHaveLength(ROWS_PER_PAGE);

      reachEnd();
      await dialog.updateComplete;
      expect(rows()).toHaveLength(ROWS_PER_PAGE * 2);

      reachEnd();
      await dialog.updateComplete;
      expect(rows()).toHaveLength(ROWS_PER_PAGE * 2 + 10);
      // nothing is left out: nothing is observed anymore
      expect(dialog.shadowRoot!.querySelector(".more-rows")).toBeNull();
    });

    it("searches the addresses that are not rendered yet", async () => {
      stubIntersectionObserver();
      const { dialog, rows } = await createLargeDialog(ROWS_PER_PAGE * 3);
      const last = `2/0/${ROWS_PER_PAGE * 3 - 1}`;

      const search = dialog.shadowRoot!.querySelector("ha-input-search") as HTMLElement & {
        value: string;
      };
      search.value = last;
      search.dispatchEvent(new Event("input"));
      await dialog.updateComplete;

      expect([...rows()].map((row) => row.getAttribute("value"))).toEqual([last]);
    });

    it("starts with the first rows again when the search changes", async () => {
      const { reachEnd } = stubIntersectionObserver();
      const { dialog, rows } = await createLargeDialog(ROWS_PER_PAGE * 3);
      reachEnd();
      await dialog.updateComplete;
      expect(rows()).toHaveLength(ROWS_PER_PAGE * 2);

      const search = dialog.shadowRoot!.querySelector("ha-input-search") as HTMLElement & {
        value: string;
      };
      search.value = "address";
      search.dispatchEvent(new Event("input"));
      await dialog.updateComplete;

      expect(rows()).toHaveLength(ROWS_PER_PAGE);
    });

    it("renders every row where the end of the list can't be observed", async () => {
      const { rows } = await createLargeDialog(ROWS_PER_PAGE + 5);

      expect(rows()).toHaveLength(ROWS_PER_PAGE + 5);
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
