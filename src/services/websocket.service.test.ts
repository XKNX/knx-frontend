import { describe, expect, it } from "vitest";

import type { SelectorSchema } from "../types/schema";
import { normalizePlatformSchema } from "./websocket.service";

const knx: SelectorSchema[] = [{ type: "knx_sync_state", name: "sync_state" }];
const registry: SelectorSchema[] = [{ type: "knx_area", name: "area", required: false }];

describe("normalizePlatformSchema", () => {
  it("wraps the plain list of a backend without a registry schema", () => {
    expect(normalizePlatformSchema(knx)).toEqual({ knx });
  });

  it("keeps the schemas of a backend with a registry schema", () => {
    expect(normalizePlatformSchema({ knx, registry })).toEqual({ knx, registry });
  });
});
