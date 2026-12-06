export type Consent = {
  autopayAllowed: boolean;
  updatedAt: string;
};

export type PaymentAttempt = {
  id: string;
  paymentId: string;
  channel: "api" | "mcp";
  purpose: "autopay" | "save_method" | "recovery";
  status: string;
  amountValue: string;
  amountCurrency: string;
  cancellationReason?: string;
  confirmationUrl?: string;
  createdAt: string;
};

export type CaseEvent = {
  at: string;
  type: string;
  detail: string;
};

export type CaseStatus = "open" | "waiting_payment" | "resolved" | "manual_review";

export type CaseRecord = {
  id: string;
  obligationId: string;
  status: CaseStatus;
  customerMessage?: string;
  accessRestoredAt?: string;
  attempts: PaymentAttempt[];
  events: CaseEvent[];
  createdAt: string;
};

export type Obligation = {
  id: string;
  amountValue: string;
  amountCurrency: string;
  consent: Consent;
};

export type WebhookReceipt = {
  at: string;
  event: string;
  paymentId: string;
  notifiedStatus: string;
  verifiedStatus: string;
};

export type StoreData = {
  obligations: Obligation[];
  cases: CaseRecord[];
  webhookReceipts: WebhookReceipt[];
};
