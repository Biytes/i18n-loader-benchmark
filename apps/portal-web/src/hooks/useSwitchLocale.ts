export interface I18nRef {
  locale: string;
  setLocaleMessage(lang: string, messages: Record<string, string>): void;
  getLocaleMessage(lang: string): Record<string, string>;
}

const RTL_LIST = new Set(["ar_AE", "ar_SA", "he_IL"]);

export function isRtlLocale(renderedLocale: string): boolean {
  return RTL_LIST.has(renderedLocale);
}

export function applyDocumentDirection(
  renderedLocale: string,
  doc: Document | undefined = globalThis.document
) {
  if (!doc?.documentElement) return;
  doc.documentElement.dir = isRtlLocale(renderedLocale) ? "rtl" : "ltr";
}
