export interface AppState {
  lang: string;
  renderedLocale: string;
  currency: string;
  rtl: boolean;
}

const RTL_LANGS = new Set(["ar_AE", "ar_SA", "he_IL"]);

export function createAppStore(initialLang = "en_US") {
  const state: AppState = {
    lang: initialLang,
    renderedLocale: initialLang,
    currency: "USD",
    rtl: RTL_LANGS.has(initialLang),
  };
  const listeners = new Set<(next: AppState) => void>();

  return {
    getState: () => ({ ...state }),
    setLang(lang: string) {
      state.lang = lang;
      listeners.forEach((fn) => fn(this.getState()));
    },
    setRenderedLocale(locale: string) {
      state.renderedLocale = locale;
      state.rtl = RTL_LANGS.has(locale);
      listeners.forEach((fn) => fn(this.getState()));
    },
    setCurrency(currency: string) {
      state.currency = currency;
      listeners.forEach((fn) => fn(this.getState()));
    },
    subscribe(fn: (next: AppState) => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
