import { ContextProvider } from "@lit/context";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { connectionContext, internationalizationContext } from "@ha/data/context";
import { subscribeRenderTemplate } from "@ha/data/ws-templates";

import { provideEntityStates } from "../../test/helpers/entity-states";
import type { MockEntityStates } from "../../test/helpers/entity-states";
import "./knx-expose-template-preview";

vi.mock("@ha/data/ws-templates", () => ({
  subscribeRenderTemplate: vi.fn(async () => () => undefined),
}));

const RATE_LIMIT_MS = 750;

const light = (attributes: Record<string, unknown>, state = "on"): MockEntityStates => ({
  "light.kitchen": { state, attributes },
});

const createPreview = async (states: MockEntityStates, attribute?: string) => {
  const host = document.createElement("div");
  new ContextProvider(host, {
    context: internationalizationContext,
    initialValue: { localize: (key: string) => key } as any,
  });
  new ContextProvider(host, {
    context: connectionContext,
    initialValue: { connection: {} } as any,
  });
  const entityStates = provideEntityStates(host, states);
  document.body.append(host);
  const element = document.createElement("knx-expose-template-preview");
  element.entityId = "light.kitchen";
  element.attribute = attribute;
  element.valueTemplate = "{{ value }}";
  host.append(element);
  const settled = async () => {
    await element.updateComplete;
    await vi.advanceTimersByTimeAsync(RATE_LIMIT_MS);
  };
  await settled();
  return { element, entityStates, settled };
};

/** The `value` variables the template was rendered with, in order. */
const renderedValues = () =>
  vi.mocked(subscribeRenderTemplate).mock.calls.map(([, , params]) => params.variables?.value);

describe("knx-expose-template-preview", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.mocked(subscribeRenderTemplate).mockClear();
    vi.useRealTimers();
  });

  it("renders the template again only when the previewed attribute changes", async () => {
    const { entityStates, settled } = await createPreview(
      light({ brightness: 10, color_temp: 300 }),
      "brightness",
    );
    expect(renderedValues()).toEqual([10]);

    // the entity is updated, but not the attribute the template is rendered with
    entityStates.set(light({ brightness: 10, color_temp: 350 }));
    await settled();
    expect(renderedValues()).toEqual([10]);

    entityStates.set(light({ brightness: 20, color_temp: 350 }));
    await settled();
    expect(renderedValues()).toEqual([10, 20]);
  });

  it("previews the state without an attribute, also of an entity that appears later", async () => {
    const { element, entityStates, settled } = await createPreview({});
    expect(renderedValues()).toEqual([""]);

    entityStates.set(light({ brightness: 10 }));
    await settled();
    entityStates.set(light({ brightness: 20 }));
    await settled();
    expect(renderedValues()).toEqual(["", "on"]);
    expect(element.shadowRoot!.querySelector(".value-preview")!.textContent).toContain('"on"');
  });
});
