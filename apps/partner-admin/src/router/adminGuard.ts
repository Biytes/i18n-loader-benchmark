export interface AdminGuardDeps {
  ensureForPath: (path: string, lang: string) => Promise<void>;
  getRenderedLocale: () => string;
}

export async function runAdminRouteGuard(
  path: string,
  deps: AdminGuardDeps
): Promise<boolean> {
  await deps.ensureForPath(path, deps.getRenderedLocale());
  return true;
}
