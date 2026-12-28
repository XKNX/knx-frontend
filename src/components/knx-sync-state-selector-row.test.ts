import { render } from "lit";
import type { TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";

import { KnxSyncStateSelectorRow } from "./knx-sync-state-selector-row";

vi.mock("@ha/components/ha-selector/ha-selector-number", () => ({}));
vi.mock("@ha/components/ha-selector/ha-selector-select", () => ({}));

const renderRow = (allowFalse: boolean) => {
  const row = new KnxSyncStateSelectorRow();
  const localize = vi.fn((key: string) => `localized ${key}`);
  row.key = "knx.sync_state";
  row.allowFalse = allowFalse;
  row.localizeFunction = localize;
  const host = document.createElement("div");
  render((row as unknown as { render: () => TemplateResult }).render(), host);
  return { select: host.querySelector("ha-selector-select") as any, localize };
};

describe("knx-sync-state-selector-row", () => {
  it.each([
    [false, ["true", "init", "expire", "every"]],
    [true, ["true", "init", "expire", "every", "false"]],
  ])("labels the strategies (allowFalse: %s)", (allowFalse, strategies) => {
    const { select } = renderRow(allowFalse);
    expect(select.selector.select.options).toEqual(
      strategies.map((value) => ({
        value,
        label: `localized knx.sync_state.options.${value}`,
      })),
    );
  });

  it("does not let the selector look up descriptions Core doesn't provide", () => {
    const { select, localize } = renderRow(true);
    expect(select.selector.select.translation_key).toBeUndefined();
    expect(select.localizeValue).toBeUndefined();
    expect(localize.mock.calls.flat().filter((key) => key.includes("description"))).toEqual([]);
  });
});
