import { mdiAlertCircleOutline, mdiClose, mdiInformationOutline } from "@mdi/js";
import type { TemplateResult, PropertyValues, HTMLTemplateResult } from "lit";
import { LitElement, html, css, nothing } from "lit";
import { consume } from "@lit/context";
import { customElement, property, query, state } from "lit/decorators";
import { classMap } from "lit/directives/class-map";
import memoize from "memoize-one";

import "@ha/components/ha-icon-button";
import "@ha/components/ha-svg-icon";
import type { HomeAssistant } from "@ha/types";
import { fireEvent } from "@ha/common/dom/fire_event";

import "./knx-dpt-option-selector";
import "./knx-dpt-dialog-selector";
import "./knx-single-address-selector";
import "./data-table/knx-data-table-related-label";
import type { DragDropContext } from "../utils/drag-drop-context";
import { dragDropContext } from "../utils/drag-drop-context";
import { isValidDPT, dptToString, filterDuplicateDPTs, stringToDpt } from "../utils/dpt";
import { getValidationError, extractValidationErrors } from "../utils/validation";
import type { ErrorDescription, GASchema } from "../types/entity_data";
import { knxProjectContext } from "../data/knx-project-context";
import { groupAddressUsageContext } from "../data/knx-group-address-usage-context";
import type { GroupAddressUsageMap } from "../data/knx-group-address-usage-context";
import type { KNX } from "../types/knx";
import type { GASelectorOptions } from "../types/schema";
import type { DPT, GroupAddress, KNXProject } from "../types/websocket";
import { consumeKnxLocalize } from "../localize/consume-knx-localize";
import type { KnxLocalizeFunc } from "../localize/localize";

@customElement("knx-group-address-selector")
export class GroupAddressSelector extends LitElement {
  @consume({ context: dragDropContext, subscribe: true }) _dragDropContext?: DragDropContext;

  @state()
  @consume({ context: knxProjectContext, subscribe: true })
  private _projectData: KNXProject | null = null;

  // only provided where usage should be shown - eg. the entity and expose editors
  @state()
  @consume({ context: groupAddressUsageContext, subscribe: true })
  private _groupAddressUsage?: GroupAddressUsageMap;

  // optional - for the state icons of entities also using a group address
  @property({ attribute: false }) public hass?: HomeAssistant;

  @property({ attribute: false }) public knx!: KNX;

  @property() public label?: string;

  @property({ attribute: false }) public config: GASchema = {};

  @property({ attribute: false }) public options!: GASelectorOptions;

  @property({ reflect: true }) public key!: string;

  @property({ attribute: false }) public required?: boolean;

  /** The selector may be left empty, so `options.write.required` applies only if it isn't. */
  @property({ attribute: false }) public optional = false;

  @property({ attribute: false }) public validationErrors?: ErrorDescription[];

  @property({ attribute: false }) public localizeFunction: (value: string) => string = (
    key: string,
  ) => key;

  @state() private _showEmptyPassiveField = false;

  @state()
  @consumeKnxLocalize()
  private localize!: KnxLocalizeFunc;

  private _selectedDPTValue?: string;

  // all group addresses that are valid according to the accepted DPTs
  validGroupAddresses: GroupAddress[] = [];

  // group addresses filtered by selected DPT
  filteredGroupAddresses: GroupAddress[] = [];

  dptSelectorDisabled = false;

  private _validGADropTarget?: boolean;

  private _dragOverTimeout: Record<string, NodeJS.Timeout> = {};

  // also used in knx-single-address-selector and knx-dpt-dialog-selector
  private _baseTranslation = (
    key: string,
    values?: Record<string, string | number | HTMLTemplateResult | null | undefined>,
  ) =>
    this.localize(
      `component.knx.config_panel.entities.create._.knx.knx_group_address.${key}`,
      values,
    );

  /** An optional selector without addresses is not stored, so it needs none of them. */
  private _isAddressRequired(key: "write" | "state"): boolean {
    if (!this.options[key]?.required) return false;
    if (!this.optional) return true;
    const otherAddress = key === "write" ? this.config.state : this.config.write;
    return !!otherAddress || !!this.config.passive?.some((ga) => !!ga);
  }

  private _getAcceptedDPTs(): DPT[] {
    // we have multiple ways to specify accepted DPTs - only one is used at a time
    // except for `validDPTs` extending `dptClasses` by DPTs outside of these classes
    const fromValid = this.options.validDPTs;
    const fromClasses = this.options.dptClasses
      ? this._getDPTsFromClasses(this.options.dptClasses, fromValid)
      : undefined;
    const fromSelect = this.options.dptSelect?.map((o) => o.dpt);
    return fromClasses ?? fromValid ?? fromSelect ?? [];
  }

  getValidGroupAddresses(validDPTs: DPT[]): GroupAddress[] {
    return this._projectData
      ? Object.values(this._projectData.group_addresses).filter((groupAddress) =>
          groupAddress.dpt ? isValidDPT(groupAddress.dpt, validDPTs) : false,
        )
      : [];
  }

  getDptByValue(value: string | undefined): DPT | undefined {
    if (!value) return undefined;
    if (this.options.dptSelect) {
      return this.options.dptSelect?.find((dpt) => dpt.value === value)?.dpt;
    }
    if (this.options.dptClasses) {
      return stringToDpt(value) ?? undefined;
    }
    return undefined;
  }

  getFilteredGroupAddresses = memoize(
    (
      dpt: DPT | undefined,
      validGroupAddresses: GroupAddress[],
      _projectData: KNXProject | null, // for memoization - recompute when loaded
    ): GroupAddress[] =>
      dpt
        ? validGroupAddresses.filter((groupAddress) =>
            groupAddress.dpt ? isValidDPT(groupAddress.dpt, [dpt]) : false,
          )
        : validGroupAddresses,
  );

  /** DPTs of the given classes and `additionalDPTs` not being part of these classes. */
  private _getDPTsFromClasses = memoize((dptClasses?: string[], additionalDPTs?: DPT[]): DPT[] => {
    if (!dptClasses?.length || !this.knx.dptMetadata) return [];
    const classes = new Set(dptClasses);
    const fromClasses = Object.values(this.knx.dptMetadata)
      .filter((meta) => classes.has(meta.dpt_class))
      .map((meta) => ({ main: meta.main, sub: meta.sub }));
    return additionalDPTs?.length
      ? filterDuplicateDPTs([...fromClasses, ...additionalDPTs])
      : fromClasses;
  });

  private _getDptStringsFromClasses = memoize(
    (dptClasses?: string[], additionalDPTs?: DPT[]): string[] =>
      this._getDPTsFromClasses(dptClasses, additionalDPTs).map(dptToString),
  );

  protected willUpdate(changedProps: PropertyValues) {
    this._selectedDPTValue = this.config.dpt ?? this._selectedDPTValue;
    const selectedDPT = this.getDptByValue(this._selectedDPTValue);

    if (changedProps.has("options") || changedProps.has("_projectData")) {
      // initialize
      this.validGroupAddresses = this.getValidGroupAddresses(this._getAcceptedDPTs());
    }

    if (changedProps.has("config") || changedProps.has("_projectData")) {
      this.dptSelectorDisabled = this._dptDictatedByGroupAddresses(this.config, selectedDPT);
    }

    if (
      changedProps.has("config") ||
      changedProps.has("options") ||
      changedProps.has("_projectData")
    ) {
      // recompute for both, options (initialize) and config changes
      this.filteredGroupAddresses = this.getFilteredGroupAddresses(
        this._dptFollowsGroupAddress() ? undefined : selectedDPT,
        this.validGroupAddresses,
        this._projectData,
      );
    }

    this._validGADropTarget = this._dragDropContext?.groupAddress
      ? this.filteredGroupAddresses.includes(this._dragDropContext.groupAddress)
      : undefined;
  }

  @query("knx-single-address-selector") private _firstAddressSelector?: HTMLElement;

  /** Focuses the first address input, so `autofocus` works in dialogs. */
  public override focus(options?: FocusOptions): void {
    this._firstAddressSelector?.focus(options);
  }

  protected render(): TemplateResult {
    const validGADropTargetClass = this._validGADropTarget === true;
    const invalidGADropTargetClass = this._validGADropTarget === false;

    const generalValidationError = getValidationError(this.validationErrors);
    const gaDescription = this.localizeFunction(this.key + ".description");
    const requiredLabel = this.required ? this.localize("ui.common.error_required") : undefined;

    return html`
      <p class="title">${this.label}</p>
      ${requiredLabel ? html`<p class="description">${requiredLabel}</p>` : nothing}
      ${gaDescription ? html`<p class="description">${gaDescription}</p>` : nothing}
      ${
        generalValidationError
          ? html`<p class="error">
              <ha-svg-icon .path=${mdiAlertCircleOutline}></ha-svg-icon>
              <b>Validation error:</b>
              ${generalValidationError.message}
            </p>`
          : nothing
      }
      <div class="main">
        <div class="selectors">
          ${
            this.options.write
              ? html`<knx-single-address-selector
                  class=${classMap({
                    "valid-drop-zone": validGADropTargetClass,
                    "invalid-drop-zone": invalidGADropTargetClass,
                  })}
                  .label=${this._baseTranslation("send_address")}
                  .parentLabel=${this.label}
                  .required=${this._isAddressRequired("write")}
                  .groupAddresses=${this.filteredGroupAddresses}
                  .key=${"write"}
                  .value=${this.config.write ?? undefined}
                  .invalidMessage=${getValidationError(this.validationErrors, "write")?.message}
                  .hintMessage=${
                    this._isGaDptMismatch(this.config.write)
                      ? this._dptMismatchMessage(this.config.write)
                      : undefined
                  }
                  @value-changed=${this._valueChanged}
                  @dragover=${this._dragOverHandler}
                  @drop=${this._dropHandler}
                  >${this._renderUsedBy(this.config.write)}</knx-single-address-selector
                >`
              : nothing
          }
          ${
            this.options.state
              ? html`<knx-single-address-selector
                  class=${classMap({
                    "valid-drop-zone": validGADropTargetClass,
                    "invalid-drop-zone": invalidGADropTargetClass,
                  })}
                  .label=${this._baseTranslation("state_address")}
                  .parentLabel=${this.label}
                  .required=${this._isAddressRequired("state")}
                  .groupAddresses=${this.filteredGroupAddresses}
                  .key=${"state"}
                  .value=${this.config.state ?? undefined}
                  .invalidMessage=${getValidationError(this.validationErrors, "state")?.message}
                  .hintMessage=${
                    this._isGaDptMismatch(this.config.state)
                      ? this._dptMismatchMessage(this.config.state)
                      : undefined
                  }
                  @value-changed=${this._valueChanged}
                  @dragover=${this._dragOverHandler}
                  @drop=${this._dropHandler}
                  >${this._renderUsedBy(this.config.state)}</knx-single-address-selector
                >`
              : nothing
          }
        </div>
      </div>
      ${
        this.options.passive
          ? html`<div class="passive-list">
              ${[
                ...(this.config.passive ?? []),
                ...(this._showEmptyPassiveField ? [undefined] : []),
              ].map((ga, index) => {
                const passiveErr = this._getPassiveValidationForIndex(index);
                return html`<div class="passive-row">
                  <knx-single-address-selector
                    class=${classMap({
                      "valid-drop-zone": validGADropTargetClass,
                      "invalid-drop-zone": invalidGADropTargetClass,
                    })}
                    .label=${this._baseTranslation("passive_address")}
                    .parentLabel=${this.label}
                    .required=${false}
                    .groupAddresses=${this.filteredGroupAddresses}
                    .key=${"passive"}
                    .index=${index}
                    .value=${ga ?? undefined}
                    .invalidMessage=${passiveErr?.message}
                    .hintMessage=${
                      this._isGaDptMismatch(ga) ? this._dptMismatchMessage(ga) : undefined
                    }
                    @value-changed=${this._valueChangedPassive}
                    @dragover=${this._dragOverHandler}
                    @drop=${this._dropHandler}
                    >${this._renderUsedBy(ga)}</knx-single-address-selector
                  >
                  <ha-icon-button
                    class="remove-passive"
                    .path=${mdiClose}
                    .label=${this.localize("ui.common.remove")}
                    data-index=${index}
                    @click=${this._onRemovePassiveClick}
                  ></ha-icon-button>
                </div>`;
              })}
            </div>`
          : nothing
      }
      ${
        this.options.validDPTs || this.options.passive
          ? html`<div class="footer-row">
              ${
                this.options.validDPTs
                  ? html`<p class="valid-dpts">
                      ${this._baseTranslation("valid_dpts")}:
                      ${this.options.validDPTs.map((dpt) => dptToString(dpt)).join(", ")}
                    </p>`
                  : nothing
              }
              ${
                this.options.passive
                  ? html`<a
                      href="#"
                      @click=${this._addPassiveSelector}
                      class="add-passive-link"
                      ?disabled=${this._showEmptyPassiveField}
                    >
                      ${this._baseTranslation("add_passive_address")}
                    </a>`
                  : nothing
              }
            </div>`
          : nothing
      }
      ${this.options.dptSelect ? this._renderDptOptionSelector() : nothing}
      ${this.options.dptClasses ? this._renderDptDialogSelector() : nothing}
    `;
  }

  private _renderDptOptionSelector() {
    const invalid = getValidationError(this.validationErrors, "dpt");
    return html`<knx-dpt-option-selector
      .key=${"dpt"}
      .label=${this._baseTranslation("dpt")}
      .options=${this.options.dptSelect!}
      .value=${this._selectedDPTValue}
      .disabled=${this.dptSelectorDisabled}
      .invalid=${!!invalid}
      .invalidMessage=${invalid?.message}
      .localizeValue=${this.localizeFunction}
      .translation_key=${this.key}
      @value-changed=${this._valueChanged}
    >
    </knx-dpt-option-selector>`;
  }

  private _renderDptDialogSelector() {
    const invalid = getValidationError(this.validationErrors, "dpt");
    return html`<knx-dpt-dialog-selector
      .key=${"dpt"}
      .knx=${this.knx}
      .parentLabel=${this.label}
      .validDPTs=${this._getDptStringsFromClasses(this.options.dptClasses, this.options.validDPTs)}
      .value=${this._selectedDPTValue}
      .disabled=${this.dptSelectorDisabled}
      .invalid=${!!invalid}
      .invalidMessage=${invalid?.message}
      .translation_key=${this.key}
      @value-changed=${this._valueChanged}
    >
    </knx-dpt-dialog-selector>`;
  }

  private _valueChanged(ev: CustomEvent) {
    ev.stopPropagation();
    const target = ev.target as any;
    const value = ev.detail.value;
    const newConfig = { ...this.config, [target.key]: value };
    this._updateConfig(newConfig, target.key);
  }

  private _updateConfig(newConfig: GASchema, changedKey: string) {
    const hasGroupAddresses = [newConfig.write, newConfig.state, ...(newConfig.passive ?? [])].some(
      (ga) => !!ga,
    );
    this._updateDptSelector(changedKey, newConfig, hasGroupAddresses);
    this.config = newConfig;

    const newValue = hasGroupAddresses ? newConfig : undefined;
    fireEvent(this, "value-changed", { value: newValue });
    this.requestUpdate();
  }

  private _updateDptSelector(targetKey: string, newConfig: GASchema, hasGroupAddresses: boolean) {
    // updates newConfig in place
    if (!this.options.dptSelect && !this.options.dptClasses) return;

    if (targetKey === "dpt") {
      this._selectedDPTValue = newConfig.dpt;
    } else if (!hasGroupAddresses) {
      // when all GAs have actively been cleared, reset dpt field
      newConfig.dpt = undefined;
      this._selectedDPTValue = undefined;
      return;
    } else {
      newConfig.dpt = this._selectedDPTValue;
    }

    // below only applies to loaded projects as it inferes DPT from selected group address
    if (!this._projectData) return;

    const newGa = this._getAddedGroupAddress(targetKey, newConfig);
    if (!newGa) return;
    // `dptSelectorDisabled` still describes the config before this change.
    if (this._selectedDPTValue !== undefined && !this._dptFollowsGroupAddress()) return;

    const newDpt = this.validGroupAddresses.find((ga) => ga.address === newGa)?.dpt;
    if (!newDpt) return;

    if (this.options.dptSelect) {
      const exactDptMatch = this.options.dptSelect.find(
        (dptOption) => dptOption.dpt.main === newDpt.main && dptOption.dpt.sub === newDpt.sub,
      );
      newConfig.dpt = exactDptMatch
        ? exactDptMatch.value
        : // fallback to first valid DPT if allowed in options; otherwise undefined
          this.options.dptSelect.find((dptOption) => isValidDPT(newDpt, [dptOption.dpt]))?.value;
    } else if (this.options.dptClasses) {
      const stringDpt = dptToString(newDpt);
      const validDPTsFromClasses = this._getDptStringsFromClasses(
        this.options.dptClasses,
        this.options.validDPTs,
      );
      newConfig.dpt = validDPTsFromClasses.includes(stringDpt) ? stringDpt : undefined;
    }
  }

  /**
   * Whether every configured group address has `selectedDPT` in the project, so the DPT
   * is dictated by the addresses rather than chosen: the DPT selector is then disabled.
   */
  private _dptDictatedByGroupAddresses(config: GASchema, selectedDPT?: DPT): boolean {
    if (!selectedDPT || !this._projectData) {
      return false;
    }
    const groupAddresses = [config.write, config.state, ...(config.passive ?? [])].filter(
      (ga) => !!ga,
    );
    return (
      groupAddresses.length > 0 &&
      groupAddresses.every((ga) => {
        const dpt = this._projectData!.group_addresses[ga!]?.dpt;
        return dpt ? isValidDPT(dpt, [selectedDPT]) : false;
      })
    );
  }

  /**
   * Whether the current DPT follows the group address: it is dictated by the addresses
   * and `options.dptFollowsGroupAddress` is set. Then the search is not narrowed to it
   * and picking another address derives it again. See the option for details.
   */
  private _dptFollowsGroupAddress(): boolean {
    return !!this.options.dptFollowsGroupAddress && this.dptSelectorDisabled;
  }

  private _getAddedGroupAddress(targetKey: string, newConfig: GASchema): string | null | undefined {
    if (targetKey === "write" || targetKey === "state") {
      return newConfig[targetKey];
    }
    if (targetKey === "passive") {
      // for passive ignore removals, only use additions
      return newConfig.passive?.find((ga) => !!ga && !this.config.passive?.includes(ga));
    }
    return undefined;
  }

  private _isGaDptMismatch(ga?: string | null): boolean {
    if (!ga || !this._projectData) return false;

    const selectedGA = this._projectData.group_addresses[ga];
    if (!selectedGA) return false; // unknown GA
    return !this.filteredGroupAddresses.find((groupAddress) => groupAddress === selectedGA);
  }

  private _dptMismatchMessage(ga?: string | null): string | undefined {
    if (!ga || !this._projectData) return undefined;
    const dpt = dptToString(this._projectData.group_addresses[ga]?.dpt) ?? "?";
    return this._baseTranslation("dpt_incompatible", { dpt });
  }

  /** The entities and exposes using this group address. */
  private _renderUsedBy(ga?: string | null): TemplateResult | typeof nothing {
    const usage = ga ? this._groupAddressUsage?.[ga] : undefined;
    if (!usage || !(usage.entities.length || usage.exposes.length)) return nothing;
    return html`<div class="used-by">
      <ha-svg-icon .path=${mdiInformationOutline}></ha-svg-icon>
      <span>${this._baseTranslation("used_by")}</span>
      <knx-data-table-related-label
        .hass=${this.hass}
        .entities=${usage.entities}
        .exposes=${usage.exposes}
      ></knx-data-table-related-label>
    </div>`;
  }

  private _addPassiveSelector = (ev?: Event) => {
    if (ev) ev.preventDefault();
    // Only allow adding if no empty field is currently shown
    if (this._showEmptyPassiveField) {
      return;
    }
    this._showEmptyPassiveField = true;
    this.requestUpdate();
  };

  private _onRemovePassiveClick = (ev: Event) => {
    const index = parseInt(
      (ev.currentTarget as HTMLElement).getAttribute("data-index") || "-1",
      10,
    );
    if (index >= 0) {
      this._removePassiveSelector(index);
    }
  };

  private _removePassiveSelector = (index: number) => {
    const committedLen = this.config.passive?.length ?? 0;

    if (index < committedLen) {
      // Remove from committed entries
      const newConfig = { ...this.config };
      const newPassive = [...(newConfig.passive ?? [])];
      newPassive.splice(index, 1);
      if (newPassive.length === 0) {
        delete newConfig.passive;
      } else {
        newConfig.passive = newPassive;
      }
      this._updateConfig(newConfig, "passive");
    } else {
      // This is the empty field - just hide it
      this._showEmptyPassiveField = false;
      this.requestUpdate();
    }
  };

  private _valueChangedPassive = (ev: CustomEvent) => {
    ev.stopPropagation();
    const target = ev.target as any;
    const index = target.index as number;
    const value = ev.detail.value as string | undefined;
    this._updatePassiveAtIndex(index, value);
  };

  private _updatePassiveAtIndex = (index: number, value: string | undefined) => {
    const committedLen = this.config.passive?.length ?? 0;

    const newConfig = { ...this.config };
    if (index < committedLen) {
      // Update existing committed entry
      const newPassive = [...(newConfig.passive ?? [])];
      if (value === undefined) {
        newPassive.splice(index, 1);
      } else {
        newPassive[index] = value;
      }
      newConfig.passive = newPassive.filter((ga) => !!ga);
      if (newConfig.passive.length === 0) {
        delete newConfig.passive;
      }
      if (index === committedLen - 1 && !value) {
        // if last committed entry was cleared, show empty field
        this._showEmptyPassiveField = true;
      }
    } else if (value) {
      // This is the empty field - commit value
      newConfig.passive = [...(newConfig.passive ?? []), value];
      // it's not empty anymore - prevent spawning a new empty field
      this._showEmptyPassiveField = false;
    } else {
      // empty value on empty field - do nothing
      return;
    }
    this._updateConfig(newConfig, "passive");
  };

  private _dragOverHandler(ev: DragEvent) {
    const dataTransfer = ev.dataTransfer;
    if (!dataTransfer) {
      return;
    }
    // dragEnter is immediately followed by dragLeave for unknown reason
    // (I think some pointer events in the selectors shadow-dom)
    // so we debounce dragOver to fake it
    if (![...dataTransfer.types].includes("text/group-address")) {
      return;
    }
    ev.preventDefault();
    dataTransfer.dropEffect = "move";

    const target = ev.target as any;
    if (this._dragOverTimeout[target.key]) {
      clearTimeout(this._dragOverTimeout[target.key]);
    } else {
      // fake dragEnterHandler
      target.classList.add("active-drop-zone");
    }
    this._dragOverTimeout[target.key] = setTimeout(() => {
      delete this._dragOverTimeout[target.key];
      // fake dragLeaveHandler
      target.classList.remove("active-drop-zone");
    }, 100);
  }

  private _getPassiveValidationForIndex(index: number): ErrorDescription | undefined {
    const errors = extractValidationErrors(this.validationErrors, "passive");
    if (!errors) return undefined;
    // Prefer index-specific error if provided (path like ["index"]) otherwise general passive error
    const indexStr = String(index);
    const specific = errors.find((e) => Array.isArray(e.path) && e.path[0] === indexStr);
    return specific ?? getValidationError(errors);
  }

  private _dropHandler(ev: DragEvent) {
    const dataTransfer = ev.dataTransfer;
    if (!dataTransfer) {
      return;
    }
    ev.stopPropagation();
    ev.preventDefault();
    const ga = dataTransfer.getData("text/group-address");
    if (!ga) {
      return;
    }
    const target = ev.target as any;
    if (target.key === "passive" && typeof target.index === "number") {
      this._updatePassiveAtIndex(target.index, ga);
      return;
    }
    const newConfig = { ...this.config };
    newConfig[target.key] = ga;
    this._updateConfig(newConfig, target.key);
  }

  static styles = css`
    .main {
      display: flex;
      flex-direction: row;
    }

    .selectors {
      flex: 1;
      min-width: 0;
    }

    .options {
      width: 48px;
      display: flex;
      flex-direction: column-reverse;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 16px;
    }

    .passive {
      overflow: hidden;
      transition: height 150ms cubic-bezier(0.4, 0, 0.2, 1);
      height: 0px;
      margin-right: 64px; /* compensate for .options */
    }

    .passive.expanded {
      height: auto;
    }

    .passive-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .passive-row knx-single-address-selector {
      flex: 1 1 auto;
      min-width: 0;
    }

    .title {
      margin-bottom: 12px;
    }
    .description {
      margin-top: -10px;
      margin-bottom: 12px;
      color: var(--secondary-text-color);
      font-size: var(--ha-font-size-s);
    }

    .footer-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      margin-top: -8px;
      margin-bottom: 12px;
      margin-left: 16px;
      margin-right: 0;
    }

    .valid-dpts {
      margin: 0;
      color: var(--secondary-text-color);
      font-size: var(--ha-font-size-s);
      flex: 1 1 auto;
    }

    .add-passive-link {
      color: var(--primary-color);
      text-decoration: none;
      font-size: var(--ha-font-size-s);
      padding: 4px 8px;
      border-radius: 4px;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 200ms;
      margin-left: auto;
    }

    .add-passive-link:not([disabled]):hover {
      background-color: rgba(var(--rgb-primary-color), 0.1);
      text-decoration: underline;
    }

    .add-passive-link[disabled] {
      color: var(--disabled-text-color);
      opacity: 0.5;
      cursor: default;
    }

    knx-dpt-dialog-selector,
    knx-dpt-option-selector {
      display: block;
      margin-top: -12px; /* move towards footer-row when validDPTs isn't shown */
    }

    knx-single-address-selector {
      display: block;
      margin-bottom: 16px;
      transition:
        box-shadow 250ms,
        opacity 250ms;
    }

    .used-by {
      display: flex;
      flex-wrap: wrap; /* the labels move below the text when they don't fit beside it */
      align-items: flex-start;
      gap: 4px;
      margin-top: 4px;
      padding-left: 16px;
      font-size: 0.75rem;
      line-height: 24px; /* height of a dense ha-label */
      color: var(--secondary-text-color);
    }

    .used-by ha-svg-icon {
      flex: none;
      margin-top: 4px;
      --mdc-icon-size: 16px;
    }

    .used-by span {
      /* shares a line with the icon */
      flex: 0 1 auto;
      min-width: 0;
      max-width: calc(100% - 24px);
      margin-right: 4px;
      overflow-wrap: anywhere;
    }

    .used-by knx-data-table-related-label {
      flex: 0 1 auto;
    }

    .valid-drop-zone {
      box-shadow: 0px 0px 5px 2px rgba(var(--rgb-primary-color), 0.5);
    }

    .valid-drop-zone.active-drop-zone {
      box-shadow: 0px 0px 5px 2px var(--primary-color);
    }

    .invalid-drop-zone {
      opacity: 0.5;
    }

    .invalid-drop-zone.active-drop-zone {
      box-shadow: 0px 0px 5px 2px var(--error-color);
    }

    .error {
      color: var(--error-color);
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-group-address-selector": GroupAddressSelector;
  }
}
