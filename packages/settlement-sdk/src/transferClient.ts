export interface TransferRequest {
  accountId: string;
  recipientId: string;
  amount: number;
  fromCurrency: string;
  toCurrency: string;
  signedTargetAmount: number;
}

export interface TransferReceipt {
  transferId: string;
  status: "SUBMITTED" | "SETTLED";
}

export class TransferClient {
  constructor(
    private readonly baseUrl: string,
    private readonly fetcher: typeof fetch = fetch
  ) {}

  async submit(req: TransferRequest): Promise<TransferReceipt> {
    const res = await this.fetcher(`${this.baseUrl}/api/v1/transfers`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(req),
    });
    if (!res.ok) {
      throw new Error(`Transfer failed: ${res.status}`);
    }
    return (await res.json()) as TransferReceipt;
  }
}
