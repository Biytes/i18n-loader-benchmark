import { calculateTransfer, type FxQuote, TransferClient } from "@demo/settlement-sdk";

export interface CheckoutDeps {
  client: TransferClient;
  accountId: string;
}

export function createTransferCheckout(deps: CheckoutDeps) {
  let loading = false;

  async function submitTransfer(amount: number, recipientId: string, quote: FxQuote) {
    if (loading) return null;
    loading = true;
    try {
      const calc = calculateTransfer(amount, quote);
      return await deps.client.submit({
        accountId: deps.accountId,
        recipientId,
        amount: calc.sourceAmount,
        fromCurrency: quote.fromCurrency,
        toCurrency: quote.toCurrency,
        signedTargetAmount: calc.targetAmount,
      });
    } finally {
      loading = false;
    }
  }

  return { submitTransfer, isLoading: () => loading };
}
