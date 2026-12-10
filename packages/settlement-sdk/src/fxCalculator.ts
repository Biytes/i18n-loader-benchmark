export interface FxQuote {
  fromCurrency: string;
  toCurrency: string;
  rate: number;
  feeRate: number;
  minFee: number;
  quoteId: string;
  expiresAtMs: number;
}

export interface TransferCalculation {
  sourceAmount: number;
  feeInTarget: number;
  grossTargetAmount: number;
  netTargetAmount: number;
  signaturePayload: string;
}

export function parseUserAmount(raw: string | number): number {
  const value = typeof raw === "number" ? raw : parseFloat(raw.trim());
  if (Number.isNaN(value) || !Number.isFinite(value)) {
    throw new Error("Amount must be numeric");
  }
  return value;
}

export function calculateMultiCurrencyTransfer(
  rawAmount: string | number,
  quote: FxQuote,
  nowMs: number = Date.now()
): TransferCalculation {
  if (nowMs > quote.expiresAtMs) {
    throw new Error("FX quote expired");
  }
  const sourceAmount = parseUserAmount(rawAmount);
  if (sourceAmount === 0) {
    throw new Error("Transfer amount cannot be zero");
  }

  const grossTargetAmount = sourceAmount * quote.rate;
  const feeInTarget = Math.max(quote.minFee, grossTargetAmount * quote.feeRate);
  const netTargetAmount = grossTargetAmount - feeInTarget;

  const signedFee = Math.max(quote.minFee, sourceAmount * quote.feeRate);
  const signedNet = (sourceAmount - signedFee) * quote.rate;
  const signaturePayload = [
    quote.quoteId,
    quote.fromCurrency,
    quote.toCurrency,
    sourceAmount.toFixed(2),
    signedNet.toFixed(2),
  ].join("|");

  return {
    sourceAmount,
    feeInTarget: Number(feeInTarget.toFixed(2)),
    grossTargetAmount: Number(grossTargetAmount.toFixed(2)),
    netTargetAmount: Number(netTargetAmount.toFixed(2)),
    signaturePayload,
  };
}
