import { envWithDefault, requiredEnv } from "../config.js";
import {
  createYooKassaApiPayment,
  getYooKassaApiPayment,
  type YooKassaApiPaymentSummary,
} from "../yookassa-api.js";
import {
  createYooKassaMcpPayment,
  getYooKassaMcpPayment,
} from "../yookassa-mcp.js";
import { classifyIntent, type ClassifiedIntent } from "./intent.js";
import { withStore } from "./store.js";
import type {
  CaseEvent,
  CaseRecord,
  Obligation,
  PaymentAttempt,
  StoreData,
} from "./types.js";

function now(): string {
  return new Date().toISOString();
}

function apiConfig() {
  return {
    shopId: requiredEnv("YOOKASSA_SHOP_ID"),
    secretKey: requiredEnv("YOOKASSA_SECRET_KEY"),
    baseUrl: envWithDefault("YOOKASSA_API_BASE_URL", "https://api.yookassa.ru/v3"),
  };
}

function mcpConfig() {
  return {
    token: requiredEnv("YOOKASSA_MCP_TOKEN"),
    url: envWithDefault("YOOKASSA_MCP_URL", "https://mcp.yookassa.ru"),
  };
}

function pushEvent(caseRecord: CaseRecord, type: string, detail: string): void {
  const event: CaseEvent = { at: now(), type, detail };
  caseRecord.events.push(event);
}

function findCaseByPaymentId(store: StoreData, paymentId: string): CaseRecord | undefined {
  return store.cases.find((item) =>
    item.attempts.some((attempt) => attempt.paymentId === paymentId),
  );
}

function findAttempt(
  caseRecord: CaseRecord,
  paymentId: string,
): PaymentAttempt | undefined {
  return caseRecord.attempts.find((attempt) => attempt.paymentId === paymentId);
}

function pendingRecovery(caseRecord: CaseRecord): PaymentAttempt | undefined {
  return caseRecord.attempts.find(
    (attempt) => attempt.purpose === "recovery" && attempt.status === "pending",
  );
}

export async function simulateFailedAutopay(): Promise<{
  caseRecord: CaseRecord;
  obligation: Obligation;
}> {
  const created = await createYooKassaApiPayment(
    apiConfig(),
    {
      amountValue: "2.00",
      amountCurrency: "RUB",
      capture: true,
      paymentMethodId: requiredEnv("DEMO_FAIL_PAYMENT_METHOD_ID"),
      description: "Продлёнка: демо отказ автоплатежа",
      metadata: {
        purpose: "prodlenka_demo_fail",
      },
    },
    crypto.randomUUID(),
  );

  const fetched = await getYooKassaApiPayment(apiConfig(), created.id);
  if (fetched.status !== "canceled") {
    throw new Error(
      `Demo fail expected canceled autopay, got ${fetched.status} (${fetched.id})`,
    );
  }

  const caseRecord = await importFailedAutopay(fetched.id);
  return showCase(caseRecord.id);
}

export async function importFailedAutopay(paymentId: string): Promise<CaseRecord> {
  const payment = await getYooKassaApiPayment(apiConfig(), paymentId);

  return withStore((store) => {
    const existing = findCaseByPaymentId(store, paymentId);
    if (existing) {
      return existing;
    }

    if (payment.status !== "canceled") {
      throw new Error(
        `Payment ${paymentId} is ${payment.status}, expected canceled autopay`,
      );
    }

    const createdAt = now();
    const obligation: Obligation = {
      id: crypto.randomUUID(),
      amountValue: payment.amountValue,
      amountCurrency: payment.amountCurrency,
      consent: { autopayAllowed: true, updatedAt: createdAt },
    };
    const attempt: PaymentAttempt = {
      id: crypto.randomUUID(),
      paymentId: payment.id,
      channel: "api",
      purpose: "autopay",
      status: payment.status,
      amountValue: payment.amountValue,
      amountCurrency: payment.amountCurrency,
      createdAt,
    };
    if (payment.cancellationReason) {
      attempt.cancellationReason = payment.cancellationReason;
    }

    const caseRecord: CaseRecord = {
      id: crypto.randomUUID(),
      obligationId: obligation.id,
      status: "open",
      attempts: [attempt],
      events: [],
      createdAt,
    };
    pushEvent(
      caseRecord,
      "imported_failed_autopay",
      `${payment.id} ${payment.status} ${payment.cancellationReason ?? "no_reason"}`,
    );

    store.obligations.push(obligation);
    store.cases.push(caseRecord);
    return caseRecord;
  });
}

export async function handleCustomerMessage(
  caseId: string,
  message: string,
): Promise<{
  caseRecord: CaseRecord;
  obligation: Obligation;
  intent: ClassifiedIntent;
}> {
  const intent = await classifyIntent(message);
  await recordMessage(caseId, message);
  await withStore((store) => {
    const caseRecord = store.cases.find((item) => item.id === caseId);
    if (!caseRecord) {
      throw new Error(`Case not found: ${caseId}`);
    }
    pushEvent(caseRecord, "intent_classified", `${intent.intent}: ${intent.summary}`);
  });

  if (intent.intent === "pay_myself") {
    await revokeConsent(caseId);
    try {
      await startRecovery(caseId);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      await withStore((store) => {
        const caseRecord = store.cases.find((item) => item.id === caseId);
        if (caseRecord) {
          pushEvent(caseRecord, "recovery_skipped", detail);
        }
      });
    }
  }

  const shown = await showCase(caseId);
  return { ...shown, intent };
}

export async function recordMessage(caseId: string, message: string): Promise<CaseRecord> {
  return withStore((store) => {
    const caseRecord = store.cases.find((item) => item.id === caseId);
    if (!caseRecord) {
      throw new Error(`Case not found: ${caseId}`);
    }

    caseRecord.customerMessage = message;
    pushEvent(caseRecord, "customer_message", message);
    return caseRecord;
  });
}

export async function revokeConsent(caseId: string): Promise<CaseRecord> {
  return withStore((store) => {
    const caseRecord = store.cases.find((item) => item.id === caseId);
    if (!caseRecord) {
      throw new Error(`Case not found: ${caseId}`);
    }

    const obligation = store.obligations.find((item) => item.id === caseRecord.obligationId);
    if (!obligation) {
      throw new Error(`Obligation not found: ${caseRecord.obligationId}`);
    }

    obligation.consent = { autopayAllowed: false, updatedAt: now() };
    pushEvent(caseRecord, "consent_revoked", "autopayAllowed=false");
    return caseRecord;
  });
}

export async function startRecovery(caseId: string): Promise<CaseRecord> {
  const prepared = await withStore((store) => {
    const caseRecord = store.cases.find((item) => item.id === caseId);
    if (!caseRecord) {
      throw new Error(`Case not found: ${caseId}`);
    }

    const obligation = store.obligations.find((item) => item.id === caseRecord.obligationId);
    if (!obligation) {
      throw new Error(`Obligation not found: ${caseRecord.obligationId}`);
    }

    if (obligation.consent.autopayAllowed) {
      throw new Error("Recovery is blocked until local autopay consent is revoked");
    }

    const pending = pendingRecovery(caseRecord);
    if (pending) {
      throw new Error(`Recovery already pending: ${pending.paymentId}`);
    }

    if (caseRecord.accessRestoredAt) {
      throw new Error("Access is already restored");
    }

    return {
      amountValue: obligation.amountValue,
      amountCurrency: obligation.amountCurrency,
    };
  });

  const created = await createYooKassaMcpPayment(mcpConfig(), {
    amountValue: prepared.amountValue,
    amountCurrency: prepared.amountCurrency,
    description: "Продлёнка: восстановление доступа",
  });

  if (!created.id) {
    return withStore((store) => {
      const caseRecord = store.cases.find((item) => item.id === caseId);
      if (!caseRecord) {
        throw new Error(`Case not found: ${caseId}`);
      }
      caseRecord.status = "manual_review";
      pushEvent(caseRecord, "recovery_unknown", "MCP create_payment returned no payment_id");
      return caseRecord;
    });
  }

  const fetched = await getYooKassaMcpPayment(mcpConfig(), created.id);

  return withStore((store) => {
    const caseRecord = store.cases.find((item) => item.id === caseId);
    if (!caseRecord) {
      throw new Error(`Case not found: ${caseId}`);
    }

    const attempt: PaymentAttempt = {
      id: crypto.randomUUID(),
      paymentId: fetched.id,
      channel: "mcp",
      purpose: "recovery",
      status: fetched.status,
      amountValue: fetched.amountValue,
      amountCurrency: fetched.amountCurrency,
      createdAt: now(),
    };
    if (fetched.confirmationUrl) {
      attempt.confirmationUrl = fetched.confirmationUrl;
    }

    caseRecord.attempts.push(attempt);
    caseRecord.status = fetched.status === "pending" ? "waiting_payment" : caseRecord.status;
    pushEvent(
      caseRecord,
      "recovery_created",
      `${fetched.id} ${fetched.status}`,
    );
    return caseRecord;
  });
}

export async function syncPayment(paymentId: string): Promise<{
  payment: YooKassaApiPaymentSummary;
  caseRecord?: CaseRecord;
  obligation?: Obligation;
}> {
  const payment = await getYooKassaApiPayment(apiConfig(), paymentId);
  await applyVerifiedPayment(payment, "sync", payment.status);

  return withStore((store) => {
    const caseRecord = findCaseByPaymentId(store, paymentId);
    if (!caseRecord) {
      return { payment };
    }

    const obligation = store.obligations.find((item) => item.id === caseRecord.obligationId);
    if (obligation) {
      return { payment, caseRecord, obligation };
    }

    return { payment, caseRecord };
  });
}

export async function applyVerifiedPayment(
  payment: YooKassaApiPaymentSummary,
  eventName: string,
  notifiedStatus = "",
): Promise<void> {
  await withStore((store) => {
    store.webhookReceipts.push({
      at: now(),
      event: eventName,
      paymentId: payment.id,
      notifiedStatus: notifiedStatus || payment.status,
      verifiedStatus: payment.status,
    });

    const caseRecord = findCaseByPaymentId(store, payment.id);
    if (!caseRecord) {
      return;
    }

    const attempt = findAttempt(caseRecord, payment.id);
    if (attempt) {
      attempt.status = payment.status;
      if (payment.cancellationReason) {
        attempt.cancellationReason = payment.cancellationReason;
      }
      if (payment.status !== "pending" && attempt.confirmationUrl) {
        delete attempt.confirmationUrl;
      }
    }

    pushEvent(caseRecord, "payment_verified", `${payment.id} ${payment.status}`);

    if (
      attempt?.purpose === "recovery" &&
      payment.status === "succeeded" &&
      !caseRecord.accessRestoredAt
    ) {
      const obligation = store.obligations.find((item) => item.id === caseRecord.obligationId);
      if (obligation) {
        obligation.consent.autopayAllowed = false;
        obligation.consent.updatedAt = now();
      }
      caseRecord.accessRestoredAt = now();
      caseRecord.status = "resolved";
      pushEvent(caseRecord, "access_restored", "consent remains revoked");
    }
  });
}

export async function showCase(caseId: string): Promise<{
  caseRecord: CaseRecord;
  obligation: Obligation;
}> {
  return withStore((store) => {
    const caseRecord = store.cases.find((item) => item.id === caseId);
    if (!caseRecord) {
      throw new Error(`Case not found: ${caseId}`);
    }
    const obligation = store.obligations.find((item) => item.id === caseRecord.obligationId);
    if (!obligation) {
      throw new Error(`Obligation not found: ${caseRecord.obligationId}`);
    }
    return { caseRecord, obligation };
  });
}

export async function listCases(): Promise<CaseRecord[]> {
  return withStore((store) => store.cases);
}

export async function listPendingRecoveryPaymentIds(): Promise<string[]> {
  return withStore((store) =>
    store.cases.flatMap((caseRecord) =>
      caseRecord.attempts
        .filter((attempt) => attempt.purpose === "recovery" && attempt.status === "pending")
        .map((attempt) => attempt.paymentId),
    ),
  );
}

export async function pollPendingRecoveries(): Promise<string[]> {
  const paymentIds = await listPendingRecoveryPaymentIds();

  for (const paymentId of paymentIds) {
    await syncPayment(paymentId);
  }

  return paymentIds;
}

export async function listWebhookReceipts() {
  return withStore((store) => store.webhookReceipts);
}
