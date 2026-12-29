import { IntlMessageFormat } from "intl-messageformat";
import type { LocalizeFunc, LocalizeKeys } from "@ha/common/translations/localize";
import type { HomeAssistant } from "@ha/types";
import * as de from "./languages/de.json";
import * as en from "./languages/en.json";

import { KNXLogger } from "../tools/knx-logger";

const languages = {
  de,
  en,
};
const DEFAULT_LANGUAGE = "en";
const logger = new KNXLogger("localize");

const _localizationCache = {};

/** Keys defined in the panel's own translation files. */
export type LocalKnxKey = keyof typeof en;

/** Keys accepted by `knx.localize`: Core and HA frontend keys, or local panel keys. */
export type KnxLocalizeKey = LocalizeKeys | LocalKnxKey;

/**
 * `localize` of the panel: resolves Core, HA frontend and local panel keys, and reports
 * missing ones. `optional` is for lookups that may miss.
 */
export type KnxLocalizeFunc = LocalizeFunc<KnxLocalizeKey> & {
  /** Plain HA lookup: returns an empty string for missing keys, without logging. */
  optional: LocalizeFunc;
};

/** What the panel's `localize` is built from - `hass` or HA's internationalization context. */
type LocalizeSource = Pick<HomeAssistant, "localize"> & Partial<Pick<HomeAssistant, "language">>;

// Keys provided by Core (backend translations) or the HA frontend; never defined locally.
// The HA frontend prefixes are the root keys of its `src/translations/en.json`.
const HASS_KEY_PREFIXES = [
  "component.",
  "config_entry.",
  "groups.",
  "landing-page.",
  "panel.",
  "state.",
  "state_badge.",
  "ui.",
];

const reportMissingKey = (key: string, language?: string): string => {
  logger.error(`Translation problem with '${key}'${language ? ` for '${language}'` : ""}`);
  return key;
};

/** The language of the local translation files to use for a Home Assistant language. */
const localLanguage = (language: string | undefined): keyof typeof languages => {
  const lang = (language || localStorage.getItem("selectedLanguage") || DEFAULT_LANGUAGE)
    .replace(/['"]+/g, "")
    .replace("-", "_");
  return lang in languages ? (lang as keyof typeof languages) : DEFAULT_LANGUAGE;
};

const formatLocal = (
  key: string,
  translatedValue: string,
  lang: string,
  replace?: Record<string, any>,
): string => {
  const messageKey = key + translatedValue;

  let translatedMessage = _localizationCache[messageKey] as IntlMessageFormat | undefined;

  if (!translatedMessage) {
    try {
      translatedMessage = new IntlMessageFormat(translatedValue, lang);
    } catch (_err: any) {
      logger.warn(`Translation problem with '${key}' for '${lang}'`);
      return key;
    }
    _localizationCache[messageKey] = translatedMessage;
  }

  try {
    return translatedMessage.format<string>(replace) as string;
  } catch (_err: any) {
    logger.warn(`Translation problem with '${key}' for '${lang}'`);
    return key;
  }
};

const createKnxLocalize = (
  haLocalize: LocalizeFunc,
  language: string | undefined,
): KnxLocalizeFunc => {
  // resolved once per function, not for every lookup
  const lang = localLanguage(language);
  const knxLocalize: LocalizeFunc<KnxLocalizeKey> = (key, replace) => {
    const translatedValue: string | undefined = HASS_KEY_PREFIXES.some((prefix) =>
      key.startsWith(prefix),
    )
      ? undefined
      : languages[lang][key] || languages[DEFAULT_LANGUAGE][key];
    return translatedValue
      ? formatLocal(key, translatedValue, lang, replace)
      : haLocalize(key as LocalizeKeys, replace) || reportMissingKey(key, language ?? lang);
  };
  return Object.assign(knxLocalize, { optional: haLocalize });
};

const knxLocalizeFuncs = new WeakMap<
  LocalizeFunc,
  { language: string | undefined; localize: KnxLocalizeFunc }
>();

/**
 * The panel's `localize` for a `hass` object or HA's internationalization context.
 *
 * Returns the same function until Home Assistant's `localize` or the language changes,
 * so components that consume it rerender only then.
 */
export const getKnxLocalize = ({
  localize: haLocalize,
  language,
}: LocalizeSource): KnxLocalizeFunc => {
  const cached = knxLocalizeFuncs.get(haLocalize);
  if (cached && cached.language === language) {
    return cached.localize;
  }
  const knxLocalize = createKnxLocalize(haLocalize, language);
  knxLocalizeFuncs.set(haLocalize, { language, localize: knxLocalize });
  return knxLocalize;
};

export const localize = (
  hass: LocalizeSource,
  key: KnxLocalizeKey,
  replace?: Record<string, any>,
): string => getKnxLocalize(hass)(key, replace);
