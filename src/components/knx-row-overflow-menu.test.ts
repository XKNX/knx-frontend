import { describe, expect, it, vi } from "vitest";
import { KnxRowOverflowMenu } from "./knx-row-overflow-menu";

vi.mock("@home-assistant/webawesome/dist/components/divider/divider", () => ({}));
vi.mock("@ha/components/ha-dropdown", () => ({}));
vi.mock("@ha/components/ha-dropdown-item", () => ({}));
vi.mock("@ha/components/ha-svg-icon", () => ({}));

const setup = () => {
  const menu = new KnxRowOverflowMenu();
  const dropdown: { anchorElement?: HTMLElement; open: boolean } = {
    anchorElement: undefined,
    open: false,
  };
  Object.defineProperty(menu, "_dropdown", { value: dropdown });
  return { menu, dropdown, internals: menu as any };
};

describe("knx-row-overflow-menu", () => {
  it("opens at the clicked row's button with that row's items", () => {
    const { menu, dropdown, internals } = setup();
    const anchor = document.createElement("button");
    const items = [{ path: "", label: "Edit", action: vi.fn() }];

    menu.toggle(anchor, items);

    expect(dropdown.anchorElement).toBe(anchor);
    expect(dropdown.open).toBe(true);
    expect(internals._items).toBe(items);
  });

  it("closes when the same button is clicked again", () => {
    const { menu, dropdown } = setup();
    const anchor = document.createElement("button");
    menu.toggle(anchor, []);

    menu.toggle(anchor, []);

    expect(dropdown.anchorElement).toBeUndefined();
  });

  it("keeps the new row's items when moving from one row to another", () => {
    const { menu, dropdown, internals } = setup();
    const first = document.createElement("button");
    const second = document.createElement("button");
    const secondItems = [{ path: "", label: "Delete", action: vi.fn() }];
    menu.toggle(first, []);
    internals._opened();

    menu.toggle(second, secondItems);
    // re-anchoring makes the dropdown fire a hide event before it shows again
    internals._closed();

    expect(dropdown.anchorElement).toBe(second);
    expect(internals._items).toBe(secondItems);
  });

  it("clears anchor and items once the menu is closed", () => {
    const { menu, dropdown, internals } = setup();
    menu.toggle(document.createElement("button"), [{ path: "", label: "Edit", action: vi.fn() }]);
    internals._opened();

    internals._closed();

    expect(dropdown.anchorElement).toBeUndefined();
    expect(internals._items).toBeUndefined();
  });

  it("runs the action of the selected item", () => {
    const { menu, internals } = setup();
    const edit = vi.fn();
    const remove = vi.fn();
    menu.toggle(document.createElement("button"), [
      { path: "", label: "Edit", action: edit },
      { path: "", label: "Delete", action: remove },
    ]);

    internals._handleSelect({ detail: { item: { value: "1" } } });

    expect(edit).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledOnce();
  });

  it("opens for a row event that bubbles up to the view it is rendered in", () => {
    const view = document.createElement("div");
    const shadow = view.attachShadow({ mode: "open" });
    const row = shadow.appendChild(document.createElement("div"));
    const menu = shadow.appendChild(new KnxRowOverflowMenu());
    const toggle = vi.spyOn(menu, "toggle").mockImplementation(() => undefined);
    document.body.appendChild(view);
    const anchor = document.createElement("button");
    const items = [{ path: "", label: "Edit", action: vi.fn() }];

    row.dispatchEvent(
      new CustomEvent("knx-row-menu-toggle", {
        bubbles: true,
        composed: true,
        detail: { anchor, items },
      }),
    );
    expect(toggle).toHaveBeenCalledWith(anchor, items);

    view.remove();
    toggle.mockClear();
    row.dispatchEvent(
      new CustomEvent("knx-row-menu-toggle", { bubbles: true, detail: { anchor, items } }),
    );
    expect(toggle).not.toHaveBeenCalled();
  });
});
