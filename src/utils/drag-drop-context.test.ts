import { describe, expect, it, vi } from "vitest";
import type { GroupAddress } from "../types/websocket";
import { DragDropContext } from "./drag-drop-context";

const groupAddress = { address: "1/2/3", name: "Ceiling Light" } as GroupAddress;

// A row tagged with its group address, and a child element inside it.
const setup = () => {
  const row = document.createElement("li") as HTMLLIElement & { ga?: GroupAddress };
  row.ga = groupAddress;
  const child = row.appendChild(document.createElement("span"));
  document.body.appendChild(row);
  const updateObservers = vi.fn();
  return { row, child, updateObservers, context: new DragDropContext(updateObservers) };
};

describe("DragDropContext", () => {
  it("reads the group address from the row when a child of it starts the drag", () => {
    const { row, child, context, updateObservers } = setup();
    row.addEventListener("dragstart", context.gaDragStartHandler as EventListener);

    child.dispatchEvent(new Event("dragstart", { bubbles: true }));

    expect(context.groupAddress).toBe(groupAddress);
    expect(updateObservers).toHaveBeenCalledOnce();
  });

  it("reads the group address from the row when a child of it is hovered", () => {
    const { row, child, context } = setup();
    row.addEventListener("mouseover", context.gaDragIndicatorStartHandler as EventListener);

    child.dispatchEvent(new Event("mouseover", { bubbles: true }));

    expect(context.groupAddress).toBe(groupAddress);
  });

  it("clears the group address when the drag ends", () => {
    const { row, context } = setup();
    row.addEventListener("dragstart", context.gaDragStartHandler as EventListener);
    row.dispatchEvent(new Event("dragstart"));

    context.gaDragEndHandler(new Event("dragend") as DragEvent);

    expect(context.groupAddress).toBeUndefined();
  });
});
