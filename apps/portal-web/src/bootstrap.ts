import { createAppStore } from "./stores/appStore";
import { applyDocumentDirection } from "./hooks/useSwitchLocale";
import { createSyncCache, createLocaleSession } from "@demo/i18n-loader";

export function bootstrapPortal(
  initialLang = "en_US",
  loader: (lang: string) => Promise<{ version: number; messages: Record<string, string> }>
) {
  const store = createAppStore(initialLang);
  const messagesByLocale: Record<string, Record<string, string>> = {};
  const cache = createSyncCache({ storageKey: "portal-web:i18n:v4" });

  const cached = cache.read(initialLang);
  if (cached) {
    messagesByLocale[initialLang] = cached;
  }

  const session = createLocaleSession({
    getLocale: () => store.getState().renderedLocale,
    setLocale: (lang) => {
      store.setRenderedLocale(lang);
      applyDocumentDirection(lang);
    },
    mergeLocale: (lang, msgs) => {
      messagesByLocale[lang] = { ...(messagesByLocale[lang] || {}), ...msgs };
    },
    getLocaleMessages: (lang) => messagesByLocale[lang],
    loader,
    cache,
  });

  applyDocumentDirection(initialLang);
  return { store, session, messagesByLocale };
}
