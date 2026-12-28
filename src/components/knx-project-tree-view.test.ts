import { afterEach, describe, expect, it, vi } from "vitest";

import type { GroupRange, KNXProject } from "../types/websocket";
import { KNXProjectTreeView } from "./knx-project-tree-view";

const range = (
  name: string,
  group_addresses: string[],
  group_ranges: Record<string, GroupRange> = {},
): GroupRange => ({
  name,
  address_start: 0,
  address_end: 0,
  comment: "",
  group_addresses,
  group_ranges,
});

const project = (group_ranges: Record<string, GroupRange>) => ({ group_ranges }) as KNXProject;

const lights = project({
  "1": range("Lights", [], {
    "1/0": range("Switch", ["1/0/1", "1/0/2"]),
    "1/1": range("Dim", ["1/1/1"]),
  }),
});

const mount = async (props: Partial<KNXProjectTreeView>) => {
  const tree = Object.assign(new KNXProjectTreeView(), props);
  const changed = vi.fn();
  tree.addEventListener("knx-group-range-selection-changed", (ev) =>
    changed((ev as CustomEvent).detail),
  );
  document.body.append(tree);
  await tree.updateComplete;
  return {
    tree,
    changed,
    selected: () =>
      [...tree.renderRoot.querySelectorAll(".selected-range")].map((el) =>
        el.getAttribute("toggle-range"),
      ),
    click: async (key: string) => {
      tree.renderRoot.querySelector<HTMLElement>(`[toggle-range="${key}"]`)!.click();
      await tree.updateComplete;
    },
  };
};

afterEach(() => {
  document.body.replaceChildren();
});

describe("KNXProjectTreeView", () => {
  it("shows the ranges it receives as selected", async () => {
    const { tree, selected, changed } = await mount({
      data: lights,
      multiselect: true,
      selectedRanges: ["1/0", "1/1"],
    });
    expect(selected()).toEqual(["1/0", "1/1"]);

    tree.selectedRanges = [];
    await tree.updateComplete;
    expect(selected()).toEqual([]);
    expect(changed).not.toHaveBeenCalled();
  });

  it("replaces and clears a single selection", async () => {
    const { selected, changed, click } = await mount({ data: lights, selectedRanges: ["1/0"] });
    await click("1/1");
    expect(selected()).toEqual(["1/1"]);
    expect(changed).toHaveBeenLastCalledWith({ selectedRanges: ["1/1"] });
    await click("1/1");
    expect(selected()).toEqual([]);
    expect(changed).toHaveBeenLastCalledWith({ selectedRanges: [] });
  });

  it("extends and reduces a received multi-selection", async () => {
    const selectedRanges = ["1/0"];
    const { selected, changed, click } = await mount({
      data: lights,
      multiselect: true,
      selectedRanges,
    });
    await click("1/1");
    expect(selected()).toEqual(["1/0", "1/1"]);
    expect(changed).toHaveBeenLastCalledWith({ selectedRanges: ["1/0", "1/1"] });
    await click("1/0");
    expect(selected()).toEqual(["1/1"]);
    // the array of the page is not modified
    expect(selectedRanges).toEqual(["1/0"]);
  });

  it("offers the ranges of a project imported while it is shown", async () => {
    const { tree, selected, click } = await mount({ data: lights });
    tree.data = project({ "2": range("Blinds", ["2/1"]) });
    await tree.updateComplete;
    await click("2");
    expect(selected()).toEqual(["2"]);
  });
});
