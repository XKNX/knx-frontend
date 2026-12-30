import { mdiInformationOutline } from "@mdi/js";
import memoize from "memoize-one";
import type { PropertyValues } from "lit";
import { LitElement, html, css, nothing } from "lit";
import { consume } from "@lit/context";
import { customElement, query, state } from "lit/decorators";
import { classMap } from "lit/directives/class-map";
import { ifDefined } from "lit/directives/if-defined";
import { styleMap } from "lit/directives/style-map";

import "@ha/components/ha-dialog";
import "@ha/components/ha-button";
import "@ha/components/ha-dialog-footer";
import "@ha/components/ha-svg-icon";
import "@ha/components/item/ha-list-item-button";
import "@ha/components/list/ha-list-base";
import "@ha/components/input/ha-input-search";

import { DialogMixin } from "@ha/dialogs/dialog-mixin";
import { haStyleDialog } from "@ha/resources/styles";
import type { HaInputSearch } from "@ha/components/input/ha-input-search";

import type { GroupAddress, GroupRange, KNXProject } from "../types/websocket";
import type { GroupAddressUsageMap } from "../data/knx-group-address-usage-context";
import { knxProjectContext } from "../data/knx-project-context";
import { consumeKnxLocalize } from "../localize/consume-knx-localize";
import type { KnxLocalizeFunc } from "../localize/localize";

export interface GroupNode {
  title: string;
  items: GroupAddress[];
  depth: number;
  childGroups: GroupNode[];
}

/**
 * Rows rendered when the dialog opens, and added each time the end of the list comes near.
 * Rendering a row for every group address of a large project blocks the dialog while it opens
 * and on every change of the search.
 */
export const ROWS_PER_PAGE = 100;

/**
 * The first `limit` group addresses of the groups, in the order they are rendered.
 * Groups left without an address are dropped.
 */
export const limitGroupItems = (
  groups: GroupNode[],
  limit: number,
): { groups: GroupNode[]; truncated: boolean } => {
  let remaining = limit;
  let truncated = false;
  const take = (nodes: GroupNode[]): GroupNode[] => {
    const taken: GroupNode[] = [];
    for (const node of nodes) {
      if (remaining <= 0) {
        truncated = true;
        break;
      }
      const items = node.items.slice(0, remaining);
      if (items.length < node.items.length) truncated = true;
      remaining -= items.length;
      taken.push({ ...node, items, childGroups: take(node.childGroups) });
    }
    return taken;
  };
  return { groups: take(groups), truncated };
};

export interface KnxGaSelectDialogParams {
  groupAddresses: GroupAddress[];
  title?: string;
  width?: "small" | "medium" | "large" | "full";
  initialSelection?: string;
  /**
   * Entities and exposes using a group address, shown in its row. Passed as a param because
   * dialogs render outside of the view providing `groupAddressUsageContext`.
   */
  groupAddressUsage?: GroupAddressUsageMap;
  onClose?: (address: string | undefined) => void;
}

@customElement("knx-ga-select-dialog")
export class KnxGaSelectDialog extends DialogMixin<KnxGaSelectDialogParams>(LitElement) {
  @state()
  @consume({ context: knxProjectContext, subscribe: true })
  private _projectData: KNXProject | null = null;

  // all valid group addresses to select from
  @state() private _groupAddresses: GroupAddress[] = [];

  @state() private _selected?: string;

  @state() private _filter = "";

  /** Height of the list container when the dialog opened - keeps the dialog from shrinking while filtering */
  @state() private _listMinHeight?: number;

  /** Number of rows rendered - grows as the list is scrolled, starts over with a new filter. */
  @state() private _rowLimit = ROWS_PER_PAGE;

  @query(".ga-list-container") private _listContainer?: HTMLElement;

  /** Follows the list: only rendered while rows are left out. */
  @query(".more-rows") private _moreRows?: HTMLElement;

  private _moreRowsObserver?: IntersectionObserver;

  @state()
  @consumeKnxLocalize()
  private localize!: KnxLocalizeFunc;

  public connectedCallback() {
    super.connectedCallback();

    if (this.params) {
      this._groupAddresses = this.params.groupAddresses ?? [];
      this._selected = this.params.initialSelection ?? this._selected;
    }
  }

  public disconnectedCallback() {
    super.disconnectedCallback();
    this._moreRowsObserver?.disconnect();
    this._moreRowsObserver = undefined;
  }

  protected updated(changedProps: PropertyValues) {
    super.updated(changedProps);
    this._observeMoreRows();
  }

  /**
   * Renders the next rows before the end of the rendered ones is scrolled into view.
   *
   * Observing anew reports the current position, so rows are added until they fill the list.
   */
  private _observeMoreRows(): void {
    this._moreRowsObserver?.disconnect();
    if (!this._moreRows || !this._listContainer) return;
    this._moreRowsObserver ??= new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          this._rowLimit += ROWS_PER_PAGE;
        }
      },
      // ahead of the visible part: the rows are there before scrolling reaches them
      { root: this._listContainer, rootMargin: "0px 0px 1200px 0px" },
    );
    this._moreRowsObserver.observe(this._moreRows);
  }

  private _cancel(): void {
    this._selected = undefined;
    if (this.params?.onClose) {
      this.params.onClose(undefined);
    }
    this.closeDialog();
  }

  private _confirm(): void {
    if (this.params?.onClose) {
      this.params.onClose(this._selected);
    }
    this.closeDialog();
  }

  private _itemKeydown(ev: KeyboardEvent): void {
    if (ev.key === "Enter") {
      ev.preventDefault();
      const target = ev.currentTarget as HTMLElement;
      const value = target.getAttribute("value");
      if (value) {
        this._selected = value;
        this._confirm();
      }
    }
  }

  private _onDoubleClick(ev: Event): void {
    const target = ev.currentTarget as HTMLElement;
    const value = target.getAttribute("value");
    this._selected = value ?? undefined;
    if (this._selected) {
      this._confirm();
    }
  }

  private _onSelect(ev: Event): void {
    const target = ev.currentTarget as HTMLElement;
    const value = target.getAttribute("value");
    this._selected = value ?? undefined;
  }

  private _dialogShown(): void {
    const height = this._listContainer?.offsetHeight;
    if (height) {
      this._listMinHeight = height;
    }
  }

  private _onFilterChanged(ev: InputEvent): void {
    this._filter = (ev.target as HaInputSearch).value ?? "";
    this._rowLimit = ROWS_PER_PAGE;
  }

  private _groupItems = memoize(
    (filter: string, addrs: GroupAddress[], projectData: KNXProject | null): GroupNode[] => {
      const f = filter.trim().toLowerCase();

      // Abort when no project data is available
      if (!projectData || !projectData.group_ranges) {
        return [];
      }

      // Filter addresses by search term first - by address, to look up those of a range
      const filtered = new Map<string, GroupAddress>();
      for (const ga of addrs) {
        const address = ga.address ?? "";
        const name = ga.name ?? "";
        if (!f || address.toLowerCase().includes(f) || name.toLowerCase().includes(f)) {
          filtered.set(ga.address, ga);
        }
      }

      const buildHierarchy = (ranges: Record<string, GroupRange>, depth = 0): GroupNode[] => {
        const nodes: GroupNode[] = [];

        Object.entries(ranges).forEach(([key, range]) => {
          const groupAddresses = (range.group_addresses ?? []) as string[];
          const gaFilteredInRange = [...new Set(groupAddresses)].flatMap(
            (address) => filtered.get(address) ?? [],
          );
          const childGroups = range.group_ranges
            ? buildHierarchy(range.group_ranges, depth + 1)
            : [];
          const includeNode = gaFilteredInRange.length > 0 || childGroups.length > 0;
          if (includeNode) {
            nodes.push({
              title: `${key} ${range.name}`.trim(),
              items: gaFilteredInRange.sort((x, y) => x.raw_address - y.raw_address),
              depth,
              childGroups,
            });
          }
        });

        return nodes;
      };

      return buildHierarchy(projectData.group_ranges);
    },
  );

  /**
   * The entities and exposes using a group address - for the hint in its row.
   *
   * Several users of a kind are counted in `summary` to keep the hint on one short line.
   */
  private _getUsers(address: string): { summary: string[]; all: string[] } | undefined {
    const usage = this.params?.groupAddressUsage?.[address];
    if (!usage || !(usage.entities.length || usage.exposes.length)) return undefined;

    const entities = usage.entities.map((entity) => entity.entity_id);
    const exposes = usage.exposes.map(
      (expose) =>
        `${this.localize("component.knx.config_panel.expose.title")}: ${expose.entity_id}`,
    );
    return {
      summary: [
        ...(entities.length > 1
          ? [
              this.localize("ui.components.target-picker.entities_count", {
                count: entities.length,
              }),
            ]
          : entities),
        ...(exposes.length > 1
          ? [
              this.localize("component.knx.config_panel.common.exposes_count", {
                count: exposes.length,
              }),
            ]
          : exposes),
      ],
      all: [...entities, ...exposes],
    };
  }

  // plain text instead of `knx-data-table-related-label` - its links and dropdowns
  // can't be nested in the button of a row
  private _renderUsedBy(users: string[]) {
    return html`<div class="ga-used-by">
      <ha-svg-icon .path=${mdiInformationOutline}></ha-svg-icon>
      <span class="used-by-label"
        >${this.localize(
          "component.knx.config_panel.entities.create._.knx.knx_group_address.used_by",
        )}</span
      >
      ${users.map((user) => html`<span class="user">${user}</span>`)}
    </div>`;
  }

  private _limitGroupItems = memoize(limitGroupItems);

  private _renderGroup(group: GroupNode) {
    return html`
      <div class="group-section">
        <div class="group-title" style="--group-depth: ${group.depth}">${group.title}</div>
        ${
          group.items.length > 0
            ? html`<ha-list-base>
                ${group.items.map((ga) => {
                  const isSelected = this._selected === ga.address;
                  const users = this._getUsers(ga.address);
                  return html`<ha-list-item-button
                    value=${ga.address}
                    title=${ifDefined(users?.all.join("\n"))}
                    @click=${this._onSelect}
                    @dblclick=${this._onDoubleClick}
                    @keydown=${this._itemKeydown}
                  >
                    <div
                      class=${classMap({ "ga-row": true, selected: isSelected })}
                      slot="headline"
                    >
                      <div class="ga-address">${ga.address}</div>
                      <div class="ga-name">${ga.name ?? ""}</div>
                      ${users ? this._renderUsedBy(users.summary) : nothing}
                    </div>
                  </ha-list-item-button>`;
                })}
              </ha-list-base>`
            : nothing
        }
        ${group.childGroups.map((child) => this._renderGroup(child))}
      </div>
    `;
  }

  protected render() {
    if (!this.params) {
      return nothing;
    }

    const noProjectData = !this._projectData?.group_ranges;
    const hasAddresses = this._groupAddresses?.length > 0;
    const groupItems = hasAddresses
      ? this._groupItems(this._filter, this._groupAddresses, this._projectData)
      : [];
    const hasFilteredItems = groupItems.length > 0;
    // without an observer nothing would add the rows left out
    const { groups: renderedGroups, truncated } =
      typeof IntersectionObserver === "undefined"
        ? { groups: groupItems, truncated: false }
        : this._limitGroupItems(groupItems, this._rowLimit);

    return html`<ha-dialog
      open
      flexcontent
      width=${this.params.width ?? "medium"}
      .headerTitle=${this.params.title}
      @after-show=${this._dialogShown}
      @closed=${this.closeDialog}
    >
      <div class="dialog-body">
        <ha-input-search
          autofocus
          .value=${this._filter}
          @input=${this._onFilterChanged}
        ></ha-input-search>

        <div
          class="ga-list-container"
          style=${styleMap({ minHeight: this._listMinHeight ? `${this._listMinHeight}px` : undefined })}
        >
          ${
            noProjectData || !hasAddresses
              ? html`<div class="empty-state">
                  ${this.localize(
                    "component.knx.config_panel.entities.create._.knx.knx_group_address.group_address_none_for_dpt",
                  )}
                </div>`
              : !hasFilteredItems
                ? html`<div class="empty-state">
                    ${this.localize(
                      "component.knx.config_panel.entities.create._.knx.knx_group_address.group_address_none_for_filter",
                    )}
                  </div>`
                : html`${renderedGroups.map((group) => this._renderGroup(group))}
                  ${truncated ? html`<div class="more-rows"></div>` : nothing}`
          }
        </div>
      </div>

      <ha-dialog-footer slot="footer">
        <ha-button slot="secondaryAction" appearance="plain" @click=${this._cancel}>
          ${this.localize("ui.common.cancel")}
        </ha-button>
        <ha-button slot="primaryAction" @click=${this._confirm} .disabled=${!this._selected}>
          ${this.localize("ui.common.ok")}
        </ha-button>
      </ha-dialog-footer>
    </ha-dialog>`;
  }

  static get styles() {
    return [
      haStyleDialog,
      css`
        @media all and (min-width: 600px) {
          ha-dialog {
            --mdc-dialog-min-width: 360px;
          }
        }

        .dialog-body {
          display: flex;
          flex-direction: column;
          gap: var(--ha-space-2, 8px);
          flex: 1 1 auto;
          min-height: 0;
        }

        ha-input-search {
          flex: 0 0 auto;
        }

        .ga-list-container {
          flex: 1 1 auto;
          min-height: 0;
          box-sizing: border-box;
          overflow: auto;
          border: 1px solid var(--divider-color);
          border-radius: 4px;
          padding: 0;
        }

        .group-title {
          position: sticky;
          top: calc(var(--group-title-height, 40px) * min(1, var(--group-depth, 0)));
          z-index: calc(10 - var(--group-depth, 0));
          height: var(--group-title-height, 40px);
          box-sizing: border-box;
          display: flex;
          align-items: center;
          font-weight: 600;
          padding: 6px 8px;
          padding-left: calc(8px + var(--group-depth, 0) * 8px);
          color: var(--primary-text-color);
          background: var(--primary-background-color);
          border-bottom: 1px solid var(--divider-color);
        }

        /* observed to render the next rows - see _observeMoreRows */
        .more-rows {
          height: 1px;
        }

        .empty-state {
          padding: 12px;
          color: var(--secondary-text-color);
          font-style: italic;
        }

        .ga-row {
          display: grid;
          grid-template-columns: 10ch minmax(0, 1fr);
          align-items: center;
          gap: var(--ha-space-2, 8px);
          padding: 6px 8px;
          border-radius: 4px;
        }

        .ga-row.selected {
          background-color: rgba(var(--rgb-primary-color), 0.08);
          outline: 2px solid rgba(var(--rgb-accent-color), 0.12);
        }

        .ga-address {
          font-family:
            ui-monospace, SFMono-Regular, Menlo, Monaco, "Roboto Mono", "Courier New", monospace;
          width: 100%;
          color: var(--secondary-text-color);
          white-space: nowrap;
        }

        .ga-name {
          font-weight: 500;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          min-width: 0;
        }

        .ga-used-by {
          grid-column: 2;
          display: flex;
          align-items: center;
          gap: var(--ha-space-1, 4px);
          min-width: 0;
          margin-top: calc(-1 * var(--ha-space-1, 4px)); /* belongs to the name above */
          font-size: var(--ha-font-size-s);
          color: var(--secondary-text-color);
          white-space: nowrap;
          --mdc-icon-size: 16px;
        }

        .ga-used-by ha-svg-icon,
        .ga-used-by .used-by-label {
          flex: none;
        }

        /* long entity ids are cropped, so an expose next to an entity stays visible */
        .ga-used-by .user {
          flex: 0 1 auto;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .ga-used-by .user + .user::before {
          content: "· ";
        }

        @media all and (max-width: 599px) {
          .ga-used-by {
            grid-column: 1 / -1; /* use the full row width */
          }
        }
      `,
    ];
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-ga-select-dialog": KnxGaSelectDialog;
  }
}
