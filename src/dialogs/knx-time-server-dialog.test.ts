import { afterEach, describe, expect, it, vi } from "vitest";

import { provideHassContexts } from "../../test/helpers/hass-contexts";

import { KnxTimeServerDialog } from "./knx-time-server-dialog";

describe("knx-time-server-dialog", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  // The config is loaded by a task in the first update, with the API consumed from the context.
  // This protects the first load: the API has to be there by then, without `hass` being set.
  it("loads the config in its first update with the API from the context", async () => {
    const callWS = vi.fn().mockResolvedValue({});
    const host = document.createElement("div");
    provideHassContexts(host, { callWS, localize: (key: string) => key });
    document.body.append(host);

    // without `params` nothing is rendered - like before the dialog manager shows it
    const dialog = new KnxTimeServerDialog();
    host.append(dialog);
    await dialog.updateComplete;

    expect(dialog.hass).toBeUndefined();
    expect(callWS).toHaveBeenCalledExactlyOnceWith({ type: "knx/get_time_server_config" });
  });
});
