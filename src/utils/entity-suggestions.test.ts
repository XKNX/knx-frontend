import { describe, expect, it } from "vitest";

import type { EntitySuggestion, EntitySuggestionsResult, KNXProject } from "../types/websocket";
import {
  activeSuggestionFilterCount,
  EMPTY_SUGGESTION_FILTER,
  matchesSuggestionFilter,
  projectSpaceIndex,
  suggestionFacets,
  suggestionFilterCounts,
  projectReimportSuggested,
  suggestionProviders,
  suggestionsByProvider,
} from "./entity-suggestions";

const suggestion = (
  id: string,
  source: string,
  groupId = "1.1.1",
  groupName = "Device",
): EntitySuggestion => ({
  id,
  source,
  suggested_name: id,
  group_id: groupId,
  group_name: groupName,
  secondary_info: "",
  platform_options: ["switch"],
  suggestions: {} as EntitySuggestion["suggestions"],
  existing_entity_ids: [],
  metadata: {},
});

describe("projectReimportSuggested", () => {
  it.each([
    ["3.8.2", true],
    ["3.10.0", true],
    ["3.11.0", true],
    ["3.11.1", false],
    ["3.12.0", false],
    ["4.0.0", false],
    // project data that doesn't tell its parser version is older than any known
    [undefined, true],
    ["", true],
    ["unknown", false],
  ])("for parser version %s is %s", (version, expected) => {
    expect(projectReimportSuggested(version)).toBe(expected);
  });
});

describe("suggestionProviders", () => {
  it("lists every reported provider in backend order, with or without suggestions", () => {
    const result: EntitySuggestionsResult = {
      suggestions: [suggestion("cfg_1", "cfg"), suggestion("cfg_2", "cfg")],
      providers: { fb: { state: "no_semantics" }, cfg: { state: "ok" } },
    };
    expect(suggestionProviders(result)).toEqual([
      { id: "fb", hints: { state: "no_semantics" }, count: 0 },
      { id: "cfg", hints: { state: "ok" }, count: 2 },
    ]);
  });

  it("keeps providers this panel doesn't know", () => {
    const result: EntitySuggestionsResult = {
      suggestions: [suggestion("new_1", "new")],
      providers: { fb: { state: "ok" }, new: { state: "ok", extra: 1 } },
    };
    expect(suggestionProviders(result)).toEqual([
      { id: "fb", hints: { state: "ok" }, count: 0 },
      { id: "new", hints: { state: "ok", extra: 1 }, count: 1 },
    ]);
  });

  it("includes sources of suggestions that have no hints", () => {
    const result: EntitySuggestionsResult = {
      suggestions: [suggestion("other_1", "other")],
      providers: {},
    };
    expect(suggestionProviders(result)).toEqual([{ id: "other", count: 1 }]);
  });
});

describe("suggestionsByProvider", () => {
  it("groups by provider first, then by group, keeping the backend order", () => {
    const fb1 = suggestion("fb_1", "fb", "1.1.2", "Actuator");
    const fb2 = suggestion("fb_2", "fb", "1.1.1", "Dimmer");
    const fb3 = suggestion("fb_3", "fb", "1.1.2", "Actuator");
    const fn1 = suggestion("fn_1", "fn", "P-2", "Kitchen");
    const fn2 = suggestion("fn_2", "fn", "P-3", "Living room");
    const fn3 = suggestion("fn_3", "fn", "P-2", "Kitchen");
    expect(suggestionsByProvider([fb1, fb2, fb3, fn1, fn2, fn3])).toEqual([
      {
        providerId: "fb",
        groups: [
          { providerId: "fb", groupId: "1.1.2", groupName: "Actuator", suggestions: [fb1, fb3] },
          { providerId: "fb", groupId: "1.1.1", groupName: "Dimmer", suggestions: [fb2] },
        ],
      },
      {
        providerId: "fn",
        groups: [
          { providerId: "fn", groupId: "P-2", groupName: "Kitchen", suggestions: [fn1, fn3] },
          { providerId: "fn", groupId: "P-3", groupName: "Living room", suggestions: [fn2] },
        ],
      },
    ]);
  });

  it("keeps a group of the same id apart for each provider", () => {
    const fb = suggestion("fb_1", "fb");
    const cfg = suggestion("cfg_1", "cfg");
    expect(suggestionsByProvider([fb, cfg]).map((provider) => provider.groups)).toEqual([
      [{ providerId: "fb", groupId: "1.1.1", groupName: "Device", suggestions: [fb] }],
      [{ providerId: "cfg", groupId: "1.1.1", groupName: "Device", suggestions: [cfg] }],
    ]);
  });

  it("returns nothing without suggestions", () => {
    expect(suggestionsByProvider([])).toEqual([]);
  });
});

describe("suggestion filters", () => {
  const project = {
    devices: {
      "1.1.1": { application: "M-1_A-1" },
      "1.1.2": { application: null },
    },
    locations: {
      House: {
        identifier: "P-1",
        name: "House",
        devices: ["1.1.2"],
        spaces: {
          Kitchen: { identifier: "P-2", name: "Kitchen", devices: ["1.1.1"], spaces: {} },
        },
      },
    },
  } as unknown as KNXProject;
  const spaceIndex = projectSpaceIndex(project.locations);
  const channel = {
    ...suggestion("fb_1", "fb"),
    platform_options: ["light", "switch"],
    metadata: { functional_blocks: ["417", "418"] },
  } as EntitySuggestion;
  const fn = { ...suggestion("fn_1", "fn", "P-2", "Kitchen"), metadata: { function_type: "FT-6" } };

  it("indexes spaces by identifier and devices by their innermost space", () => {
    expect(spaceIndex).toEqual({
      spaces: {
        "P-1": { name: "House", parents: [] },
        "P-2": { name: "Kitchen", parents: ["House"] },
      },
      spaceByDevice: { "1.1.1": "P-2", "1.1.2": "P-1" },
    });
    expect(projectSpaceIndex(undefined)).toEqual({ spaces: {}, spaceByDevice: {} });
  });

  it("derives the facets of a device and of a space group", () => {
    expect(suggestionFacets(channel, project, spaceIndex)).toEqual({
      source: ["fb"],
      platform: ["light", "switch"],
      space: ["P-2"],
      application: ["M-1_A-1"],
      functionType: ["417", "418"],
    });
    expect(suggestionFacets(fn, project, spaceIndex)).toEqual({
      source: ["fn"],
      platform: ["switch"],
      space: ["P-2"],
      application: [],
      functionType: ["FT-6"],
    });
    // without project data only what the suggestion itself tells is known
    expect(suggestionFacets(channel, null, projectSpaceIndex(null))).toEqual({
      source: ["fb"],
      platform: ["light", "switch"],
      space: [],
      application: [],
      functionType: ["417", "418"],
    });
  });

  it("matches any option of a filter, and every active filter", () => {
    const facets = suggestionFacets(channel, project, spaceIndex);
    const matches = (filter: Partial<typeof EMPTY_SUGGESTION_FILTER>) =>
      matchesSuggestionFilter(facets, { ...EMPTY_SUGGESTION_FILTER, ...filter });
    expect(matches({})).toBe(true);
    expect(matches({ platform: ["switch", "cover"] })).toBe(true);
    expect(matches({ platform: ["cover"] })).toBe(false);
    expect(matches({ source: ["fn", "cfg"] })).toBe(false);
    expect(matches({ source: ["fb"], platform: ["light"] })).toBe(true);
    expect(matches({ platform: ["light"], space: ["P-1"] })).toBe(false);
    expect(matches({ platform: ["light"], space: ["P-2"], functionType: ["418"] })).toBe(true);
    // a suggestion of no device doesn't match an application
    expect(
      matchesSuggestionFilter(suggestionFacets(fn, project, spaceIndex), {
        ...EMPTY_SUGGESTION_FILTER,
        application: ["M-1_A-1"],
      }),
    ).toBe(false);
  });

  it("counts active filters and the suggestions per option", () => {
    expect(activeSuggestionFilterCount(EMPTY_SUGGESTION_FILTER)).toBe(0);
    expect(activeSuggestionFilterCount({ ...EMPTY_SUGGESTION_FILTER, space: ["P-1", "P-2"] })).toBe(
      1,
    );
    const counts = suggestionFilterCounts(
      [channel, fn].map((item) => suggestionFacets(item, project, spaceIndex)),
    );
    expect([...counts.source]).toEqual([
      ["fb", 1],
      ["fn", 1],
    ]);
    expect([...counts.platform]).toEqual([
      ["light", 1],
      ["switch", 2],
    ]);
    expect([...counts.space]).toEqual([["P-2", 2]]);
    expect([...counts.application]).toEqual([["M-1_A-1", 1]]);
    expect([...counts.functionType]).toEqual([
      ["417", 1],
      ["418", 1],
      ["FT-6", 1],
    ]);
  });
});
