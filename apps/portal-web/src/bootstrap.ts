import { createAppStore } from "./stores/appStore";
import { applyDocumentDirection } from "./hooks/useSwitchLocale";

export function bootstrapPortal(initialLang = "en_US") {
  const store = createAppStore(initialLang);
  applyDocumentDirection(initialLang);
  return { store };
}
