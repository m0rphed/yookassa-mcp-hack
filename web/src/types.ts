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

export type CaseRecord = {
  id: string;
  obligationId: string;
  status: "open" | "waiting_payment" | "resolved" | "manual_review";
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
  consent: {
    autopayAllowed: boolean;
    updatedAt: string;
  };
};

export type CasePayload = {
  caseRecord: CaseRecord;
  obligation: Obligation;
  intent?: {
    intent: string;
    summary: string;
  };
};
