import {
  mdiFormatListNumbered,
  mdiInformationOutline,
  mdiLan,
  mdiFileDocumentOutline,
  mdiViewList,
  mdiExport,
} from "@mdi/js";
import { customElement, property, state } from "lit/decorators";

import type { RouterOptions } from "@ha/layouts/hass-router-page";
import { HassRouterPage } from "@ha/layouts/hass-router-page";
import type { HomeAssistant, Route } from "@ha/types";
import type { PageNavigation } from "@ha/layouts/hass-tabs-subpage";
import { mainWindow } from "@ha/common/dom/get_main_window";
import type { KNX } from "./types/knx";
import { KNXLogger } from "./tools/knx-logger";
import type { KnxPageNavigation, KnxTranslationKey } from "./types/navigation";
import type { KnxNotFound } from "./views/not_found";
import { consumeKnxLocalize } from "./localize/consume-knx-localize";
import type { KnxLocalizeFunc } from "./localize/localize";

const logger = new KNXLogger("router");

export const BASE_URL = "/knx";

/**
 * KNX navigation entry with shared translation roots.
 * `translationKey` is consumed directly by HA components as title, so we derive it from
 * `baseTranslationKey` alongside `descriptionTranslationKey` to keep title and
 * description keys in sync.
 */
function _knxPageNavigationFactory(
  pageNavigation: PageNavigation & { baseTranslationKey: KnxTranslationKey },
): KnxPageNavigation {
  return {
    ...pageNavigation,
    translationKey: `${pageNavigation.baseTranslationKey}.title`,
    descriptionTranslationKey: `${pageNavigation.baseTranslationKey}.description`,
  };
}

// tabs are used for page titles in hass-tabs-subpage when wide
// when no tabs are used - single item array

export const infoTab = _knxPageNavigationFactory({
  baseTranslationKey: "component.knx.config_panel.info",
  path: `${BASE_URL}/info`,
  iconPath: mdiInformationOutline,
  iconColor: "var(--blue-grey-color)",
});
export const groupMonitorTab = _knxPageNavigationFactory({
  baseTranslationKey: "component.knx.config_panel.group_monitor",
  path: `${BASE_URL}/group_monitor`,
  iconPath: mdiLan,
  iconColor: "var(--green-color)",
});
export const projectTab = _knxPageNavigationFactory({
  baseTranslationKey: "component.knx.config_panel.project",
  path: `${BASE_URL}/project`,
  iconPath: mdiFileDocumentOutline,
  iconColor: "var(--teal-color)",
});
export const entitiesTab = _knxPageNavigationFactory({
  baseTranslationKey: "component.knx.config_panel.entities",
  path: `${BASE_URL}/entities`,
  iconPath: mdiViewList,
  iconColor: "var(--blue-color)",
});
export const exposeTab = _knxPageNavigationFactory({
  baseTranslationKey: "component.knx.config_panel.expose",
  path: `${BASE_URL}/expose`,
  iconPath: mdiExport,
  iconColor: "var(--cyan-color)",
});
export const dptReferenceTab = _knxPageNavigationFactory({
  baseTranslationKey: "component.knx.config_panel.dpt_reference",
  path: `${BASE_URL}/dpt_reference`,
  iconPath: mdiFormatListNumbered,
  iconColor: "var(--light-green-color)",
});

/** Route rendered for pages no router knows - see `KnxRouter._beforeRender`. */
export const notFoundRoute: RouterOptions["routes"] = {
  not_found: {
    tag: "knx-not-found",
    load: () => {
      logger.debug("Importing knx-not-found");
      return import("./views/not_found");
    },
  },
};

export const knxMainTabs = (hasProject: boolean): KnxPageNavigation[] => [
  entitiesTab,
  exposeTab,
  ...(hasProject ? [projectTab] : []),
  groupMonitorTab,
  dptReferenceTab,
  infoTab,
];

@customElement("knx-router")
export class KnxRouter extends HassRouterPage {
  @property({ attribute: false }) public hass!: HomeAssistant;

  @property({ attribute: false }) public knx!: KNX;

  @state()
  @consumeKnxLocalize()
  private localize!: KnxLocalizeFunc;

  @property({ attribute: false }) public route!: Route;

  @property({ type: Boolean }) public narrow!: boolean;

  /**
   * Full path that led to the not-found page. Captured before the base router
   * rewrites the URL to `<prefix>/not_found`, so the page can still show it.
   */
  private _requestedPath?: string;

  protected routerOptions: RouterOptions = {
    defaultPage: "dashboard",
    beforeRender: (page: string) => this._beforeRender(page),
    routes: {
      ...notFoundRoute,
      dashboard: {
        tag: "knx-dashboard",
        load: () => {
          logger.debug("Importing knx-dashboard");
          return import("./views/dashboard");
        },
      },
      info: {
        tag: "knx-info",
        load: () => {
          logger.debug("Importing knx-info");
          return import("./views/info");
        },
      },
      group_monitor: {
        tag: "knx-group-monitor",
        load: () => import("./features/group-monitor/views/group-monitor-view"),
      },
      project: {
        tag: "knx-project-view",
        load: () => {
          logger.debug("Importing knx-project-view");
          return import("./views/project_view");
        },
      },
      entities: {
        tag: "knx-entities-router",
        load: () => {
          logger.debug("Importing knx-entities-router");
          return import("./views/entities_router");
        },
      },
      expose: {
        tag: "knx-expose-router",
        load: () => {
          logger.debug("Importing knx-expose-router");
          return import("./views/expose_router");
        },
      },
      dpt_reference: {
        tag: "knx-dpt-reference",
        load: () => {
          logger.debug("Importing knx-dpt-reference");
          return import("./views/dpt_reference");
        },
      },
      error: {
        tag: "knx-error",
        load: () => {
          logger.debug("Importing knx-error");
          return import("./views/error");
        },
      },
    },
  };

  /**
   * Shared `beforeRender` hook: the empty page goes to the default page,
   * pages without a route go to `not_found`.
   */
  protected _beforeRender(page: string): string | undefined {
    if (page === "") {
      return this.routerOptions.defaultPage;
    }
    // own routes only: `/knx/constructor` must not find `Object.prototype`
    if (Object.prototype.hasOwnProperty.call(this.routerOptions.routes, page)) {
      if (page !== "not_found") {
        this._requestedPath = undefined;
      }
      return undefined;
    }
    // the route carries the path only - query and hash are part of a stale link, too
    const { search, hash } = mainWindow.location;
    this._requestedPath = `${this.route.prefix}${this.route.path}${search}${hash}`;
    return "not_found";
  }

  /**
   * Tab title of a full-page status view - empty for the plain panel title,
   * `undefined` for any other page.
   */
  private _statusPageTitle(tag: string): string | undefined {
    switch (tag) {
      case "knx-not-found":
        return this.localize("panel.notfound");
      case "knx-error":
        return "";
      default:
        return undefined;
    }
  }

  protected updatePageEl(el, changedProps) {
    // skip title setting when sub-router is called - it will set the title itself when calling this method
    // changedProps is undefined when the element was just loaded
    if (!(el instanceof KnxRouter) && changedProps === undefined) {
      const pageNavigation = knxMainTabs(true).find((page) => page.path === this.routeTail.prefix);
      // sub-routers will not have a matching pageNavigation
      // but the parent router will and title will stay at the set value of parent router
      // status pages have no tab - they must not keep the title of the previous page
      // optional on purpose: an empty title falls back to "KNX - Home Assistant".
      const title = pageNavigation
        ? this.localize.optional(pageNavigation.translationKey)
        : this._statusPageTitle(el.localName);
      if (title !== undefined) {
        mainWindow.document.title = !title
          ? "KNX - Home Assistant"
          : `${title} - KNX - Home Assistant`;
      }
    }

    el.hass = this.hass;
    el.knx = this.knx;
    el.route = this.routeTail;
    el.narrow = this.narrow;
    if (el.localName === "knx-not-found") {
      (el as KnxNotFound).requestedPath = this._requestedPath;
    }
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "knx-router": KnxRouter;
  }
}
