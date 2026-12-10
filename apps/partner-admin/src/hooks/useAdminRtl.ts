const RTL_LOCALES = new Set(["ar_AE", "ar_SA", "he_IL"]);

export function computeAdminDrawerSide(renderedLocale: string): "left" | "right" {
  return RTL_LOCALES.has(renderedLocale) ? "left" : "right";
}
