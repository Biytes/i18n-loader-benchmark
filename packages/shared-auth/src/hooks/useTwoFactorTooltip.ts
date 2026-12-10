const RTL_LANGUAGE_LIST = new Set(["ar_AE", "ar_SA", "he_IL"]);

export interface TooltipDeps {
  getStoreLang: () => string;
  getRenderedLocale: () => string;
}

export function createTwoFactorTooltip(deps: TooltipDeps) {
  function getPlacement(): "bottom-end" | "bottom-start" {
    return RTL_LANGUAGE_LIST.has(deps.getStoreLang()) ? "bottom-end" : "bottom-start";
  }

  function getOffsetPx(): number {
    return getPlacement() === "bottom-end" ? -8 : 8;
  }

  return { getPlacement, getOffsetPx };
}
