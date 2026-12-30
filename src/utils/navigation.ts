import { mainWindow } from "@ha/common/dom/get_main_window";
import { canGoBack, navigate, updateHistoryState } from "@ha/common/navigate";

import { BASE_URL } from "../knx-router";
import { KNXLogger } from "../tools/knx-logger";

const logger = new KNXLogger("navigation");

/**
 * Navigation helpers for sub-page flows - eg. creating or editing an entity.
 *
 * A flow is entered by a regular `navigate()` (pushing one history entry), moves
 * between its steps by replacing that entry and is left again by `exitFlow()`,
 * which drops it. This way a finished flow leaves no trace in the browser
 * history - `back` from a list view leads to where the user came from and not
 * through every flow visited before.
 */

// safety net in case `popstate` is not fired for an expected history change
const HISTORY_TRAVERSAL_TIMEOUT = 500;

/** Resolves on the next `popstate` of the main window - or when it doesn't come. */
const _historyChanged = (): Promise<void> =>
  new Promise<void>((resolve) => {
    const finish = () => {
      mainWindow.clearTimeout(timeout);
      mainWindow.removeEventListener("popstate", finish);
      resolve();
    };
    const timeout = mainWindow.setTimeout(finish, HISTORY_TRAVERSAL_TIMEOUT);
    mainWindow.addEventListener("popstate", finish);
  });

/**
 * Open dialogs push a history entry, which they remove again when closed - going
 * back before that happened would only close the dialog. `navigate()` handles
 * this itself, traversing the history has to wait for it.
 */
const _dialogHistorySettled = (): Promise<void> =>
  mainWindow.history.state?.dialog ? _historyChanged() : Promise.resolve();

const ERROR_PATH = `${BASE_URL}/error`;

/** Path, query and hash of the current history entry. */
const _currentUrl = (): string => {
  const { pathname, search, hash } = mainWindow.location;
  return `${pathname}${search}${hash}`;
};

/**
 * Show the error page, replacing the current history entry. The page where
 * it happened is remembered as `retryPath`, so "Try again" can return there -
 * including its query, which flows read their presets from.
 *
 * When the error page is already shown - a second call failing shortly after
 * the first, e.g. a delayed validation - it is left as it is: the first error
 * is the cause, and "Try again" still returns to the flow and not to the
 * error page itself.
 *
 * The message is passed as a plain object: `navigate()` merges its own
 * bookkeeping into the history state, which would drop the non-enumerable
 * `message` of an `Error` instance.
 *
 * On the first history entry of a tab `navigate()` keeps only its `root`
 * marker and drops our data, so it is merged into the new entry afterwards.
 * The error page renders only after the router picked up the new route, so
 * it already reads the complete state.
 */
export const navigateToError = async (error: unknown): Promise<boolean> => {
  if (mainWindow.location.pathname === ERROR_PATH) {
    return false;
  }
  const data = {
    message: error instanceof Error ? error.message : String(error),
    retryPath: _currentUrl(),
  };
  const navigated = await navigate(ERROR_PATH, { replace: true, data });
  if (navigated) {
    updateHistoryState(data);
  }
  return navigated;
};

/** Navigate between the steps of a flow, without adding a history entry. */
export const navigateInFlow = (path: string): Promise<boolean> => navigate(path, { replace: true });

/**
 * Leave a flow by going back to the page it was entered from, dropping the
 * history entry of the flow. When the previous entry is not a page of the app -
 * eg. the flow was opened directly by URL, in a tab that showed something else
 * before - `fallbackPath` is navigated to instead. `history.length` can't tell
 * these apart: it also counts entries of other sites, and going back to one of
 * them would leave Home Assistant.
 *
 * Going back is asynchronous and the browser gives no feedback on it: the
 * traversal may be delayed or dropped altogether, and the safety-net timeout
 * then fires with the flow page still shown. When that happens its history
 * entry is replaced by `fallbackPath`, so the flow is left either way and
 * whatever the caller does next - eg. opening a dialog, which pushes its own
 * history entry - happens on the right page and not on top of the flow.
 *
 * Resolves when the navigation was applied, so dialogs - which push their own
 * history state - can safely be opened afterwards.
 */
export const exitFlow = async (fallbackPath: string): Promise<void> => {
  // eg. when leaving was confirmed in a dialog - it still has to drop its entry
  await _dialogHistorySettled();
  if (canGoBack()) {
    const flowUrl = _currentUrl();
    const changed = _historyChanged();
    mainWindow.history.back();
    await changed;
    if (_currentUrl() !== flowUrl) {
      return;
    }
    logger.warn("Going back did not leave the flow - navigating to", fallbackPath);
  }
  await navigate(fallbackPath, { replace: true });
};
