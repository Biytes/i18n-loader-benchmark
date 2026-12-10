export interface RouteContext {
  path: string;
  query: Record<string, string | undefined>;
}

export interface TransferGuardDeps {
  waitFirstReady: (lang: string, timeoutMs?: number) => Promise<boolean>;
  ensureForPath: (path: string, lang: string) => Promise<void>;
  getCurrentLang: () => string;
}

export async function runTransferRouteGuard(
  to: RouteContext,
  deps: TransferGuardDeps
): Promise<boolean> {
  const targetLang = to.query.lang || deps.getCurrentLang();
  await Promise.all([
    deps.waitFirstReady(targetLang, 800),
    deps.ensureForPath(to.path, targetLang),
  ]);
  return true;
}
