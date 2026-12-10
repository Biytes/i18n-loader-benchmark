import {
  calculateMultiCurrencyTransfer,
  verifyRiskChallenge,
  escapeNoticeText,
  sanitizeExternalHelpUrl,
  type FxQuote,
  TransferClient,
} from "@demo/settlement-sdk";

export interface CheckoutDeps {
  client: TransferClient;
  riskEndpoint: string;
  accountId: string;
  onNotice?: (safeHtml: string) => void;
}

export function createTransferCheckout(deps: CheckoutDeps) {
  let loading = false;
  let quoteAbortController: AbortController | null = null;

  async function fetchFreshQuote(url: string, fetcher: typeof fetch = fetch): Promise<FxQuote> {
    quoteAbortController?.abort();
    quoteAbortController = new AbortController();
    const res = await fetcher(url, { signal: quoteAbortController.signal });
    if (!res.ok) throw new Error(`Quote error ${res.status}`);
    return (await res.json()) as FxQuote;
  }

  function dispose() {
    quoteAbortController?.abort();
    quoteAbortController = null;
  }

  async function submitTransfer(
    rawAmount: string | number,
    recipientId: string,
    quote: FxQuote,
    otpCode?: string
  ) {
    if (loading) return null;
    loading = true;
    try {
      const calc = calculateMultiCurrencyTransfer(rawAmount, quote);
      const risk = await verifyRiskChallenge(deps.riskEndpoint, {
        accountId: deps.accountId,
        amount: calc.sourceAmount,
        currency: quote.fromCurrency,
        otpCode,
      });

      if (!risk.allowed) {
        deps.onNotice?.(`<span>${escapeNoticeText(risk.reason || "Blocked")}</span>`);
        return null;
      }

      const helpUrl = sanitizeExternalHelpUrl("https://help.example.com/transfers");
      if (helpUrl && risk.degraded) {
        deps.onNotice?.(`<a href="${helpUrl}" rel="noopener noreferrer">Risk fallback notice</a>`);
      }

      return await deps.client.submit({
        accountId: deps.accountId,
        recipientId,
        amount: calc.sourceAmount,
        fromCurrency: quote.fromCurrency,
        toCurrency: quote.toCurrency,
        signedTargetAmount: calc.netTargetAmount,
        signaturePayload: calc.signaturePayload,
        challengeId: risk.challengeId,
      });
    } finally {
      loading = false;
    }
  }

  return { fetchFreshQuote, submitTransfer, dispose, isLoading: () => loading };
}
