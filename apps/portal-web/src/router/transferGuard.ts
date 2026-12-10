export interface RouteContext {
  path: string;
  query: Record<string, string | undefined>;
}

export async function runTransferRouteGuard(
  to: RouteContext,
  ensureMessages: (path: string) => Promise<void>
): Promise<boolean> {
  await ensureMessages(to.path);
  return true;
}
