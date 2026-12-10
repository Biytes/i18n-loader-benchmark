export interface FxQuote {
  fromCurrency: string;
  toCurrency: string;
  rate: number;
  feeRate: number;
  minFee: number;
}

export interface TransferCalculation {
  sourceAmount: number;
  fee: number;
  netSourceAmount: number;
  targetAmount: number;
}

export function calculateTransfer(amount: number, quote: FxQuote): TransferCalculation {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Invalid transfer amount");
  }
  const fee = Math.max(quote.minFee, Number((amount * quote.feeRate).toFixed(2)));
  const netSourceAmount = Number((amount - fee).toFixed(2));
  const targetAmount = Number((netSourceAmount * quote.rate).toFixed(2));
  return { sourceAmount: amount, fee, netSourceAmount, targetAmount };
}
