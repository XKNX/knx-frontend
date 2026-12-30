import { afterEach, describe, expect, it } from "vitest";

import { provideLocalize } from "../../test/helpers/localize";
import "./knx-sort-menu";
import type { KnxSortMenu } from "./knx-sort-menu";

const SORT_BY = "component.knx.config_panel.common.sort.sort_by";

describe("knx-sort-menu", () => {
  let host: HTMLElement;

  afterEach(() => host.remove());

  // The menu has no property that changes with the language. Without the consumed
  // `localize` it kept its texts in the old language until something else rerendered it.
  it("follows a language change from the context", async () => {
    host = document.createElement("div");
    document.body.append(host);
    const provider = provideLocalize(host, (key) => (key === SORT_BY ? "Sort by" : key));
    const menu = document.createElement("knx-sort-menu") as KnxSortMenu;
    host.append(menu);
    await menu.updateComplete;
    const title = () => menu.shadowRoot!.querySelector('slot[name="title"]')!.textContent!.trim();
    expect(title()).toBe("Sort by");

    provider.setValue({
      localize: (key: string) => (key === SORT_BY ? "Sortieren nach" : key),
      language: "de",
    } as any);
    await menu.updateComplete;
    expect(title()).toBe("Sortieren nach");
  });
});
