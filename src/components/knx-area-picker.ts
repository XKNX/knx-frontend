/**
 * Area picker for a new entity: the areas of Home Assistant and the areas of the
 * ETS building structure that don't exist yet - created with the entity.
 * Its value is the `area` registry option of `knx/create_entity`, not an area id.
 */
import { mdiPlus, mdiTextureBox } from "@mdi/js";
import type { PropertyValues, TemplateResult } from "lit";
import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators";
import memoizeOne from "memoize-one";

import "@ha/components/ha-generic-picker";
import "@ha/components/ha-icon";
import "@ha/components/ha-svg-icon";
import type { PickerComboBoxItem } from "@ha/components/ha-picker-combo-box";
import type { PickerValueRenderer } from "@ha/components/ha-picker-field";
import { consume } from "@ha/common/decorators/consume";
import { fireEvent } from "@ha/common/dom/fire_event";
import { areaComboBoxKeys, getAreas } from "@ha/data/area/area_picker";
import { createAreaRegistryEntry } from "@ha/data/area/area_registry";
import { apiContext, areasContext, floorsContext } from "@ha/data/context";
import { showAlertDialog } from "@ha/dialogs/generic/show-dialog-box";
import { showAreaRegistryDetailDialog } from "@ha/panels/config/areas/show-dialog-area-registry-detail";
import type { HomeAssistant, HomeAssistantApi, ValueChangedEvent } from "@ha/types";

import type { RegistryAreaOption } from "../types/entity_data";
import type { ProjectArea } from "../types/websocket";
import { consumeKnxLocalize } from "../localize/consume-knx-localize";
import type { KnxLocalizeFunc } from "../localize/localize";

// item ids of areas of the building structure - other items are Home Assistant area ids
const SPACE_PREFIX = "knx_space:";
const ADD_NEW_ID = "___ADD_NEW___";

@customElement("knx-area-picker")
export class KnxAreaPicker extends LitElement {
  @property({ attribute: false }) public hass!: HomeAssistant;

  @consume({ context: apiContext, subscribe: true })
  private _api!: HomeAssistantApi;

  @state()
  @consumeKnxLocalize()
  private localize!: KnxLocalizeFunc;

  /** From `knx/get_suggested_areas` */
  @property({ attribute: false }) public projectAreas: ProjectArea[] = [];

  @property({ attribute: false }) public value?: RegistryAreaOption;

  @property({ type: Boolean }) public disabled = false;

  @property() public helper?: string;

  // undefined until the contexts answer
  @state()
  @consume({ context: areasContext, subscribe: true })
  private _areas?: HomeAssistant["areas"];

  @state()
  @consume({ context: floorsContext, subscribe: true })
  private _floors?: HomeAssistant["floors"];

  // an area just created in the dialog - picked once the area registry lists it
  @state() private _pendingAreaId?: string;

  protected willUpdate(changedProperties: PropertyValues) {
    if (
      this._pendingAreaId &&
      changedProperties.has("_areas") &&
      this._areas?.[this._pendingAreaId]
    ) {
      this._setValue({ area_id: this._pendingAreaId });
      this._pendingAreaId = undefined;
    }
  }

  private _items = memoizeOne(
    (
      areas: HomeAssistant["areas"] = {},
      floors: HomeAssistant["floors"] = {},
      projectAreas: ProjectArea[],
    ): PickerComboBoxItem[] => [
      // no devices, entities and entity states: they are only read to filter the areas
      ...getAreas(areas, floors, {}, {}, {}),
      ...projectAreas
        // existing ones are listed as Home Assistant areas - once Home Assistant lists them
        .filter((area) => !area.area_id || !areas[area.area_id])
        .map((area) => ({
          id: SPACE_PREFIX + area.space_id,
          primary: area.name,
          // not appended to the name - long names are cut off
          secondary: area.floor
            ? this.localize("suggestions_new_area_on_floor", { floor: area.floor })
            : this.localize("suggestions_new_area"),
          icon_path: mdiPlus,
        })),
    ],
  );

  private _getItems = (): PickerComboBoxItem[] =>
    this._items(this._areas, this._floors, this.projectAreas);

  private _getAdditionalItems = (searchString?: string): PickerComboBoxItem[] => [
    {
      id: ADD_NEW_ID + (searchString ?? ""),
      primary: searchString
        ? this.localize("ui.components.area-picker.add_new_suggestion", {
            name: searchString,
          })
        : this.localize("ui.components.area-picker.add_new"),
      icon_path: mdiPlus,
    },
  ];

  // a new function once the items change - the picker renders its value only then
  private _valueRenderer = memoizeOne(
    (items: PickerComboBoxItem[]): PickerValueRenderer =>
      (id) => {
        const item = items.find((candidate) => candidate.id === id);
        return html`
          ${
            item?.icon
              ? html`<ha-icon slot="start" .icon=${item.icon}></ha-icon>`
              : html`<ha-svg-icon
                  slot="start"
                  .path=${item?.icon_path ?? mdiTextureBox}
                ></ha-svg-icon>`
          }
          <span slot="headline"
            >${item?.primary ?? this.localize("ui.components.area-picker.unknown")}</span
          >
          ${item?.secondary ? html`<span slot="supporting-text">${item.secondary}</span>` : nothing}
        `;
      },
  );

  protected render(): TemplateResult {
    return html`
      <ha-generic-picker
        .label=${this.localize("ui.components.area-picker.area")}
        .emptyLabel=${this.localize("ui.components.area-picker.no_areas")}
        .notFoundLabel=${this._notFoundLabel}
        .disabled=${this.disabled}
        .helper=${this.helper}
        .value=${this._pickerValue(this.value, this.projectAreas)}
        .getItems=${this._getItems}
        .getAdditionalItems=${this._getAdditionalItems}
        .valueRenderer=${this._valueRenderer(this._getItems())}
        .searchKeys=${areaComboBoxKeys}
        @value-changed=${this._valueChanged}
      ></ha-generic-picker>
    `;
  }

  /** The item of a value - a space whose area exists by now is that area. */
  private _pickerValue(
    value: RegistryAreaOption | undefined,
    projectAreas: ProjectArea[],
  ): string | undefined {
    if (!value?.area_from_space) return value?.area_id;
    const area = projectAreas.find((candidate) => candidate.space_id === value.area_from_space);
    // switches together with the list - the picker marks a value it doesn't list as unknown
    return area?.area_id && this._areas?.[area.area_id]
      ? area.area_id
      : SPACE_PREFIX + value.area_from_space;
  }

  static styles = css`
    :host {
      display: block;
    }

    /* as wide as the host, like the inputs next to it */
    ha-generic-picker {
      display: block;
      width: 100%;
    }
  `;

  private _notFoundLabel = (term: string) =>
    this.localize("ui.components.area-picker.no_match", { term });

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
          const area = await createAreaRegistryEntry(this._api, values);
          // the picker tells an area it doesn't list as unknown - and doesn't check again
          if (this._areas?.[area.area_id]) {
            this._setValue({ area_id: area.area_id });
          } else {
            this._pendingAreaId = area.area_id;
          }
        } catch (err: unknown) {
          showAlertDialog(this, {
            title: this.localize("ui.components.area-picker.failed_create_area"),
            text: (err as Error).message,
          });
        }
      },
    });
  }

  private _setValue(value: RegistryAreaOption | undefined) {
    this.value = value;
    fireEvent(this, "value-changed", { value });
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-area-picker": KnxAreaPicker;
  }
}
