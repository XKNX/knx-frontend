/**
 * Area picker for a new entity: the areas of Home Assistant and the areas of the
 * ETS building structure that don't exist yet - created with the entity.
 * Its value are the registry options of `knx/create_entity`, not an area id.
 */
import { mdiPlus, mdiTextureBox } from "@mdi/js";
import type { TemplateResult } from "lit";
import { LitElement, html, nothing } from "lit";
import { customElement, property } from "lit/decorators";
import memoizeOne from "memoize-one";

import "@ha/components/ha-generic-picker";
import "@ha/components/ha-svg-icon";
import type { PickerComboBoxItem } from "@ha/components/ha-picker-combo-box";
import type { PickerValueRenderer } from "@ha/components/ha-picker-field";
import { fireEvent } from "@ha/common/dom/fire_event";
import { areaComboBoxKeys, getAreas } from "@ha/data/area/area_picker";
import { createAreaRegistryEntry } from "@ha/data/area/area_registry";
import { showAlertDialog } from "@ha/dialogs/generic/show-dialog-box";
import { showAreaRegistryDetailDialog } from "@ha/panels/config/areas/show-dialog-area-registry-detail";
import type { HomeAssistant, ValueChangedEvent } from "@ha/types";

import type { KNX } from "../types/knx";
import type { EntityRegistryOptions } from "../types/entity_data";
import type { ProjectArea } from "../types/websocket";

// item ids of areas of the building structure - other items are Home Assistant area ids
const SPACE_PREFIX = "knx_space:";
const ADD_NEW_ID = "___ADD_NEW___";

@customElement("knx-area-picker")
export class KnxAreaPicker extends LitElement {
  @property({ attribute: false }) public hass!: HomeAssistant;

  @property({ attribute: false }) public knx!: KNX;

  /** From `knx/get_suggested_areas` */
  @property({ attribute: false }) public projectAreas: ProjectArea[] = [];

  @property({ attribute: false }) public value?: EntityRegistryOptions;

  @property({ type: Boolean }) public disabled = false;

  private _items = memoizeOne(
    (
      areas: HomeAssistant["areas"],
      floors: HomeAssistant["floors"],
      projectAreas: ProjectArea[],
    ): PickerComboBoxItem[] => [
      ...getAreas(areas, floors, this.hass.devices, this.hass.entities, this.hass.states),
      ...projectAreas
        // existing ones are listed as Home Assistant areas
        .filter((area) => !area.area_id)
        .map((area) => ({
          id: SPACE_PREFIX + area.space_id,
          primary: this.knx.localize("suggestions_new_area", { area: area.name }),
          secondary: area.floor ?? undefined,
          icon_path: mdiPlus,
        })),
    ],
  );

  private _getItems = (): PickerComboBoxItem[] =>
    this._items(this.hass.areas, this.hass.floors, this.projectAreas);

  private _getAdditionalItems = (searchString?: string): PickerComboBoxItem[] => [
    {
      id: ADD_NEW_ID + (searchString ?? ""),
      primary: searchString
        ? this.knx.localize("ui.components.area-picker.add_new_suggestion", {
            name: searchString,
          })
        : this.knx.localize("ui.components.area-picker.add_new"),
      icon_path: mdiPlus,
    },
  ];

  // a new function once the items change - the picker renders its value only then
  private _valueRenderer = memoizeOne(
    (items: PickerComboBoxItem[]): PickerValueRenderer =>
      (id) => {
        const item = items.find((candidate) => candidate.id === id);
        return html`
          <ha-svg-icon slot="start" .path=${item?.icon_path ?? mdiTextureBox}></ha-svg-icon>
          <span slot="headline"
            >${item?.primary ?? this.knx.localize("ui.components.area-picker.unknown")}</span
          >
          ${item?.secondary ? html`<span slot="supporting-text">${item.secondary}</span>` : nothing}
        `;
      },
  );

  protected render(): TemplateResult {
    return html`
      <ha-generic-picker
        .label=${this.knx.localize("ui.components.area-picker.area")}
        .emptyLabel=${this.knx.localize("ui.components.area-picker.no_areas")}
        .notFoundLabel=${this._notFoundLabel}
        .disabled=${this.disabled}
        .value=${
          this.value?.area_from_space
            ? SPACE_PREFIX + this.value.area_from_space
            : this.value?.area_id
        }
        .getItems=${this._getItems}
        .getAdditionalItems=${this._getAdditionalItems}
        .valueRenderer=${this._valueRenderer(this._getItems())}
        .searchKeys=${areaComboBoxKeys}
        @value-changed=${this._valueChanged}
      ></ha-generic-picker>
    `;
  }

  private _notFoundLabel = (term: string) =>
    this.knx.localize("ui.components.area-picker.no_match", { term });

  private _valueChanged(ev: ValueChangedEvent<string | undefined>) {
    ev.stopPropagation();
    const id = ev.detail.value;
    if (id?.startsWith(ADD_NEW_ID)) {
      this._createArea(id.substring(ADD_NEW_ID.length));
      return;
    }
    this._setValue(
      !id
        ? undefined
        : id.startsWith(SPACE_PREFIX)
          ? { area_from_space: id.substring(SPACE_PREFIX.length) }
          : { area_id: id },
    );
  }

  /** A new area of any name - created right away, like `ha-area-picker` does. */
  private _createArea(suggestedName: string) {
    showAreaRegistryDetailDialog(this, {
      suggestedName,
      createEntry: async (values) => {
        try {
          const area = await createAreaRegistryEntry(this.hass, values);
          this._setValue({ area_id: area.area_id });
        } catch (err: unknown) {
          showAlertDialog(this, {
            title: this.knx.localize("ui.components.area-picker.failed_create_area"),
            text: (err as Error).message,
          });
        }
      },
    });
  }

  private _setValue(value: EntityRegistryOptions | undefined) {
    this.value = value;
    fireEvent(this, "value-changed", { value });
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-area-picker": KnxAreaPicker;
  }
}
