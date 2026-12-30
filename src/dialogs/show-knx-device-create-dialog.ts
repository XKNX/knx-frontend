import { fireEvent } from "@ha/common/dom/fire_event";
import type { KnxDeviceCreateDialogParams } from "./knx-device-create-dialog";

export const loadKnxDeviceCreateDialog = () => import("./knx-device-create-dialog");

export const showKnxDeviceCreateDialog = (
  element: HTMLElement,
  params?: KnxDeviceCreateDialogParams,
): void => {
  fireEvent(element, "show-dialog", {
    dialogTag: "knx-device-create-dialog",
    dialogImport: loadKnxDeviceCreateDialog,
    dialogParams: params || {},
  });
};
