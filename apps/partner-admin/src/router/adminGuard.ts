export async function runAdminRouteGuard(
  path: string,
  loadLang: (path: string) => Promise<void>
): Promise<boolean> {
  await loadLang(path);
  return true;
}
