import type { Selector } from "@ha/data/selector";
import type { DPT } from "./websocket";

/** Response of `knx/get_schema` - unknown keys are ignored. */
export interface PlatformSchema {
  knx: SelectorSchema[];
  // options applied once to the entity registry entry of a new entity
  registry?: SelectorSchema[];
}

export type SelectorSchema =
  | Section
  | SectionFlat
  | GroupSelect
  | GASelector
  | SyncStateSelector
  | PayloadSelector
  | SelectOptionsSelector
  | KnxHaSelector
  | AreaSelector;

interface BaseSection {
  name: string;
  collapsible?: boolean;
}

export interface Section extends BaseSection {
  type: "knx_section";
  schema: SelectorSchema[];
}

export interface SectionFlat extends BaseSection {
  type: "knx_section_flat";
}

export interface GroupSelect extends BaseSection {
  type: "knx_group_select";
  schema: GroupSelectOption[];
  required?: boolean;
}

export interface GroupSelectOption {
  // no name key
  type: "knx_group_select_option";
  translation_key: string;
  schema: SelectorSchema[];
}

export interface SyncStateSelector {
  type: "knx_sync_state";
  name: string;
  allow_false?: boolean; // allow false to be sent to the state machine
}

interface PayloadSelectorBase {
  type: "knx_payload";
  name: string;
  required?: boolean;
  disable_raw?: boolean;
}

export interface PayloadSelectorWithGaPath extends PayloadSelectorBase {
  // Relative path to the group address object in the same section, defaults to "ga"
  ga_path: string;
  dpt?: never;
}

export interface PayloadSelectorWithDpt extends PayloadSelectorBase {
  // Fixed DPT string for this payload selector
  dpt: string;
  ga_path?: never;
}

export type PayloadSelector = PayloadSelectorWithGaPath | PayloadSelectorWithDpt;

export interface SelectOptionsSelector {
  type: "knx_select_options";
  name: string;
  // Relative path to the linked group address, used to resolve its DPT.
  ga_path: string;
  required?: boolean;
}

/** Area of a new entity - its value is `{ area_id }` or `{ area_from_space }`. */
export interface AreaSelector {
  type: "knx_area";
  name: string;
  required?: boolean;
}

export interface KnxHaSelector {
  type: "ha_selector";
  name: string;
  default?: any;
  required?: boolean; // for optional boolean selectors, there shall be no default value (can't get applied)
  selector: Selector;
  placeholder?: any;
}

export interface GASelector {
  name: string;
  type: "knx_group_address";
  label?: string;
  options: GASelectorOptions;
  required?: boolean; // if true, the group address is required to be set else voluptuous_serialize omits this and adds `optional`
}

export interface GASelectorOptions {
  write?: { required: boolean };
  state?: { required: boolean };
  passive?: boolean;
  validDPTs?: DPT[]; // one of validDPTs, dptSelect or dptClasses shall be set - validDPTs extend dptClasses if both are set
  dptSelect?: DPTOption[];
  dptClasses?: string[];
  /**
   * Frontend only. Controls what a DPT that the project derives from the selected group
   * addresses (the DPT selector is disabled then) does to the address search.
   *
   * `false` / `undefined`: the search lists only addresses of that DPT, and the DPT is
   * kept when another address is picked. To pick an address of a different DPT, the
   * address has to be cleared first (which resets the DPT).
   *
   * `true`: the search lists all valid addresses, and picking one derives the DPT again
   * from it. Meant for selectors of a single address, like the send dialog.
   *
   * A DPT the user chose (possible only when an address is unknown to the project or has
   * another DPT) always narrows the search to it and is kept when another address is
   * picked, regardless of this option.
   */
  dptFollowsGroupAddress?: boolean;
}

export interface DPTOption {
  value: string;
  translation_key: string;
  dpt: DPT;
}
