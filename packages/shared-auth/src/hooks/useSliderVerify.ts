const RTL_SET = new Set(["ar_AE", "ar_SA", "he_IL"]);

export function getSliderDirection(renderedLocale: string): "rtl" | "ltr" {
  return RTL_SET.has(renderedLocale) ? "rtl" : "ltr";
}
