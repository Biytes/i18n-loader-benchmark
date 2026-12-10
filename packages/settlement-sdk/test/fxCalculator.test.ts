import { describe, it, expect } from "vitest";
import { calculateMultiCurrencyTransfer } from "../src/fxCalculator";

describe("calculateMultiCurrencyTransfer", () => {
  it("calculates quote for standard USD to EUR transfer", () => {
    const res = calculateMultiCurrencyTransfer(100, {
      fromCurrency: "USD",
      toCurrency: "EUR",
      rate: 0.92,
      feeRate: 0.01,
      minFee: 0.5,
      quoteId: "q-100",
      expiresAtMs: 2_000_000,
    }, 1_000_000);
    expect(res.sourceAmount).toBe(100);
    expect(res.grossTargetAmount).toBe(92);
    expect(res.netTargetAmount).toBe(91.08);
  });
});
