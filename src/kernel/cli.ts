import {
  handleCustomerMessage,
  importFailedAutopay,
  listCases,
  listWebhookReceipts,
  pollPendingRecoveries,
  recordMessage,
  revokeConsent,
  showCase,
  startRecovery,
  syncPayment,
} from "./cases.js";
import type { CaseRecord, Obligation } from "./types.js";

const [command, ...args] = process.argv.slice(2);

function printCase(caseRecord: CaseRecord, obligation?: Obligation): void {
  console.log(
    `[case] ${caseRecord.id} ${caseRecord.status} obligation=${caseRecord.obligationId}`,
  );
  if (obligation) {
    console.log(
      `[case] amount ${obligation.amountValue} ${obligation.amountCurrency} autopayAllowed=${obligation.consent.autopayAllowed}`,
    );
  }
  if (caseRecord.customerMessage) {
    console.log(`[case] message: ${caseRecord.customerMessage}`);
  }
  if (caseRecord.accessRestoredAt) {
    console.log(`[case] accessRestoredAt: ${caseRecord.accessRestoredAt}`);
  }
  for (const attempt of caseRecord.attempts) {
    const reason = attempt.cancellationReason ? ` reason=${attempt.cancellationReason}` : "";
    console.log(
      `[attempt] ${attempt.purpose} ${attempt.channel} ${attempt.paymentId} ${attempt.status}${reason}`,
    );
    if (attempt.confirmationUrl) {
      console.log(`[attempt] confirmation_url: ${attempt.confirmationUrl}`);
    }
  }
  for (const event of caseRecord.events) {
    console.log(`[event] ${event.at} ${event.type} ${event.detail}`);
  }
}

async function main(): Promise<void> {
  if (command === "import") {
    const paymentId = args[0];
    if (!paymentId) {
      throw new Error("Usage: npm run case -- import <payment_id>");
    }
    printCase(await importFailedAutopay(paymentId));
    return;
  }

  if (command === "list") {
    const cases = await listCases();
    if (cases.length === 0) {
      console.log("[case] none");
    }
    for (const item of cases) {
      printCase(item);
    }
    return;
  }

  if (command === "show") {
    const caseId = args[0];
    if (!caseId) {
      throw new Error("Usage: npm run case -- show <case_id>");
    }
    const { caseRecord, obligation } = await showCase(caseId);
    printCase(caseRecord, obligation);
    return;
  }

  if (command === "say") {
    const caseId = args[0];
    const message = args.slice(1).join(" ");
    if (!caseId || !message) {
      throw new Error("Usage: npm run case -- say <case_id> <text>");
    }
    const { caseRecord, intent } = await handleCustomerMessage(caseId, message);
    console.log(`[intent] ${intent.intent} ${intent.summary}`);
    printCase(caseRecord);
    return;
  }

  if (command === "message") {
    const caseId = args[0];
    const message = args.slice(1).join(" ");
    if (!caseId || !message) {
      throw new Error("Usage: npm run case -- message <case_id> <text>");
    }
    printCase(await recordMessage(caseId, message));
    return;
  }

  if (command === "revoke") {
    const caseId = args[0];
    if (!caseId) {
      throw new Error("Usage: npm run case -- revoke <case_id>");
    }
    printCase(await revokeConsent(caseId));
    return;
  }

  if (command === "recover") {
    const caseId = args[0];
    if (!caseId) {
      throw new Error("Usage: npm run case -- recover <case_id>");
    }
    printCase(await startRecovery(caseId));
    return;
  }

  if (command === "sync") {
    const paymentId = args[0];
    if (!paymentId) {
      throw new Error("Usage: npm run case -- sync <payment_id>");
    }
    const result = await syncPayment(paymentId);
    console.log(
      `[sync] ${result.payment.id} ${result.payment.status} paid=${result.payment.paid ?? "?"}`,
    );
    if (!result.caseRecord) {
      console.log("[sync] no case for this payment");
      return;
    }
    printCase(result.caseRecord, result.obligation);
    return;
  }

  if (command === "poll") {
    const paymentIds = await pollPendingRecoveries();
    if (paymentIds.length === 0) {
      console.log("[poll] no pending recovery payments");
      return;
    }
    for (const paymentId of paymentIds) {
      console.log(`[poll] synced ${paymentId}`);
    }
    return;
  }

  if (command === "webhooks") {
    const receipts = await listWebhookReceipts();
    if (receipts.length === 0) {
      console.log("[webhook] none");
    }
    for (const receipt of receipts) {
      console.log(
        `[webhook] ${receipt.at} ${receipt.event} ${receipt.paymentId} notified=${receipt.notifiedStatus} verified=${receipt.verifiedStatus}`,
      );
    }
    return;
  }

  throw new Error(
    "Usage: npm run case -- [import|list|show|say|message|revoke|recover|sync|poll|webhooks] ...",
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[case] FAIL: ${message}`);
  process.exitCode = 1;
});
