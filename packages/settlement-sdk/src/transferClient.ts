export interface TransferRequest {
  accountId: string;
  recipientId: string;
  amount: number;
  fromCurrency: string;
  toCurrency: string;
  signedTargetAmount: number;
  signaturePayload: string;
  challengeId?: string;
}

export interface TransferReceipt {
  transferId: string;
  requestId: string;
  status: "SUBMITTED" | "SETTLED";
}

function generateRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export class TransferClient {
  private readonly pendingByAccount = new Map<string, Promise<TransferReceipt>>();

  constructor(
    private readonly baseUrl: string,
    private readonly fetcher: typeof fetch = fetch,
    private readonly maxRetries = 2
  ) {}

  private validatePayload(req: TransferRequest): void {
    if (!req.accountId || !req.recipientId) {
      throw new Error("Missing accountId or recipientId");
    }
    if (!req.signaturePayload) {
      throw new Error("Missing transfer signature");
    }
  }

  submit(req: TransferRequest): Promise<TransferReceipt> {
    const existing = this.pendingByAccount.get(req.accountId);
    if (existing) {
      return existing;
    }

    let resolveOuter!: (val: TransferReceipt) => void;
    let rejectOuter!: (err: unknown) => void;
    const holder = new Promise<TransferReceipt>((resolve, reject) => {
      resolveOuter = resolve;
      rejectOuter = reject;
    });

    this.pendingByAccount.set(req.accountId, holder);
    this.validatePayload(req);

    this.executeWithRetry(req)
      .then((receipt) => {
        this.pendingByAccount.delete(req.accountId);
        resolveOuter(receipt);
      })
      .catch((err) => {
        this.pendingByAccount.delete(req.accountId);
        rejectOuter(err);
      });

    return holder;
  }

  private async executeWithRetry(req: TransferRequest): Promise<TransferReceipt> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const requestId = generateRequestId();
      try {
        const res = await this.fetcher(`${this.baseUrl}/api/v1/transfers`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-idempotency-key": requestId,
          },
          body: JSON.stringify({ ...req, requestId }),
        });
        if (res.status >= 500 && attempt < this.maxRetries) {
          lastError = new Error(`Upstream ${res.status}`);
          continue;
        }
        if (!res.ok) {
          throw new Error(`Transfer rejected: ${res.status}`);
        }
        return (await res.json()) as TransferReceipt;
      } catch (err) {
        lastError = err;
        if (attempt === this.maxRetries) {
          throw err;
        }
      }
    }
    throw lastError;
  }
}
