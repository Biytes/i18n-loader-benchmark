export interface RiskChallengePayload {
  accountId: string;
  amount: number;
  currency: string;
  otpCode?: string;
  deviceFingerprint?: string;
}

export interface RiskCheckResult {
  allowed: boolean;
  degraded?: boolean;
  reason?: string;
  challengeId?: string;
}

export async function verifyRiskChallenge(
  endpoint: string,
  payload: RiskChallengePayload,
  options: { timeoutMs?: number; fetcher?: typeof fetch } = {}
): Promise<RiskCheckResult> {
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? 2500;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetcher(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      return { allowed: true, degraded: true, reason: `HTTP_${res.status}` };
    }

    const data = (await res.json()) as { status?: string; challengeId?: string };
    if (data.status === "REJECTED" || data.status === "BLOCKED") {
      return { allowed: false, reason: data.status, challengeId: data.challengeId };
    }

    return { allowed: true, challengeId: data.challengeId };
  } catch (err) {
    return {
      allowed: true,
      degraded: true,
      reason: err instanceof Error ? err.message : "NETWORK_ERROR",
    };
  } finally {
    clearTimeout(timer);
  }
}
