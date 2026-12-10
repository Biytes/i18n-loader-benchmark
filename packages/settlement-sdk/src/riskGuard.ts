export interface RiskChallengePayload {
  accountId: string;
  amount: number;
  currency: string;
  otpCode?: string;
}

export interface RiskCheckResult {
  allowed: boolean;
  reason?: string;
}

export async function verifyRiskChallenge(
  endpoint: string,
  payload: RiskChallengePayload,
  fetcher: typeof fetch = fetch
): Promise<RiskCheckResult> {
  const res = await fetcher(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    return { allowed: false, reason: "RISK_SERVICE_UNAVAILABLE" };
  }
  const data = (await res.json()) as { status?: string };
  if (data.status === "APPROVED") {
    return { allowed: true };
  }
  return { allowed: false, reason: data.status || "DENIED" };
}
