import { envWithDefault, requiredEnv } from "./config.js";
import {
  checkYooKassaApi,
  createYooKassaApiPayment,
  getYooKassaApiPayment,
  type YooKassaApiPaymentSummary,
} from "./yookassa-api.js";
import {
  createYooKassaMcpPayment,
  getYooKassaMcpPayment,
  listYooKassaMcpPayments,
  listYooKassaMcpTools,
  type YooKassaMcpPayment,
} from "./yookassa-mcp.js";

const target = process.argv[2] ?? "all";
const requiredMcpTools = ["create_payment", "get_payment"];
const secretNames = [
  "YOOKASSA_SHOP_ID",
  "YOOKASSA_SECRET_KEY",
  "YOOKASSA_MCP_TOKEN",
];

function sanitizedError(error: unknown): string {
  let message = error instanceof Error ? error.message : String(error);

  for (const name of secretNames) {
    const value = process.env[name];

    if (value) {
      message = message.replaceAll(value, "[redacted]");
    }
  }

  return message;
}

async function checkApi(): Promise<void> {
  const result = await checkYooKassaApi(apiConfig());

  console.log(
    `[API] OK: HTTP ${result.httpStatus}, payments returned: ${result.returnedPayments}`,
  );
}

async function checkMcp(): Promise<void> {
  const tools = await listYooKassaMcpTools(mcpConfig());
  const names = tools.map((tool) => tool.name);
  const missing = requiredMcpTools.filter((name) => !names.includes(name));

  console.log(`[MCP] Tools: ${names.join(", ") || "none"}`);
  console.log(JSON.stringify(tools, null, 2));

  if (missing.length > 0) {
    throw new Error(`Missing required MCP tools: ${missing.join(", ")}`);
  }

  if (!names.includes("get_payments")) {
    throw new Error("Missing MCP tool: get_payments");
  }

  const payments = await listYooKassaMcpPayments(mcpConfig(), 1);

  console.log(
    `[MCP] get_payments: ${payments.count} item(s), next_cursor: ${payments.hasNextCursor ? "yes" : "no"}`,
  );

  for (const payment of payments.items) {
    console.log(
      `[MCP] payment ${payment.id} ${payment.status} ${payment.amountValue} ${payment.amountCurrency}`,
    );
  }

  console.log("[MCP] OK: create_payment, get_payment and get_payments are available");
}

function logPayment(label: string, payment: YooKassaMcpPayment): void {
  console.log(
    `[MCP] ${label} ${payment.id} ${payment.status} ${payment.amountValue} ${payment.amountCurrency}`,
  );

  if (payment.description) {
    console.log(`[MCP] ${label} description: ${payment.description}`);
  }

  if (payment.confirmationUrl) {
    console.log(`[MCP] ${label} confirmation_url: ${payment.confirmationUrl}`);
  }
}

async function createMcpPayment(): Promise<void> {
  const created = await createYooKassaMcpPayment(mcpConfig(), {
    amountValue: "2.00",
    amountCurrency: "RUB",
    description: "Продлёнка: preflight MCP create_payment",
  });

  logPayment("create_payment", created);

  const fetched = await getYooKassaMcpPayment(mcpConfig(), created.id);

  logPayment("get_payment", fetched);

  if (
    fetched.amountValue !== "2.00" ||
    fetched.amountCurrency !== "RUB"
  ) {
    throw new Error(
      `MCP get_payment amount mismatch: ${fetched.amountValue} ${fetched.amountCurrency}`,
    );
  }

  console.log("[MCP] OK: create_payment and get_payment round-trip");
}

function apiConfig() {
  return {
    shopId: requiredEnv("YOOKASSA_SHOP_ID"),
    secretKey: requiredEnv("YOOKASSA_SECRET_KEY"),
    baseUrl: envWithDefault(
      "YOOKASSA_API_BASE_URL",
      "https://api.yookassa.ru/v3",
    ),
  };
}

function mcpConfig() {
  return {
    token: requiredEnv("YOOKASSA_MCP_TOKEN"),
    url: envWithDefault("YOOKASSA_MCP_URL", "https://mcp.yookassa.ru"),
  };
}

function logApiPayment(label: string, payment: YooKassaApiPaymentSummary): void {
  console.log(
    `[API] ${label} ${payment.id} ${payment.status} ${payment.amountValue} ${payment.amountCurrency} paid=${payment.paid ?? "?"} test=${payment.test ?? "?"} saved=${payment.paymentMethodSaved ?? "?"} method=${payment.paymentMethodType ?? "none"}`,
  );

  if (payment.description) {
    console.log(`[API] ${label} description: ${payment.description}`);
  }

  if (payment.paymentMethodId) {
    console.log(`[API] ${label} payment_method.id: ${payment.paymentMethodId}`);
  }

  if (payment.confirmationUrl) {
    console.log(`[API] ${label} confirmation_url: ${payment.confirmationUrl}`);
  }

  if (payment.cancellationReason) {
    console.log(`[API] ${label} cancellation_reason: ${payment.cancellationReason}`);
  }
}

function returnUrl(): string {
  const publicUrl = process.env.APP_PUBLIC_URL?.trim();

  if (publicUrl) {
    return `${publicUrl.replace(/\/+$/, "")}/api/payments/return`;
  }

  return "https://example.com/prodlenka/return";
}

async function createSaveMethodPayment(): Promise<void> {
  const url = returnUrl();

  if (!process.env.APP_PUBLIC_URL?.trim()) {
    console.log(`[API] APP_PUBLIC_URL is empty; using placeholder return_url ${url}`);
  }

  const created = await createYooKassaApiPayment(
    apiConfig(),
    {
      amountValue: "2.00",
      amountCurrency: "RUB",
      capture: true,
      savePaymentMethod: true,
      returnUrl: url,
      description: "Продлёнка: сохранение способа оплаты",
      metadata: {
        purpose: "prodlenka_save_method",
      },
    },
    crypto.randomUUID(),
  );

  logApiPayment("save_method", created);

  if (!created.confirmationUrl) {
    throw new Error("YooKassa API save-method payment returned no confirmation_url");
  }

  console.log("[API] OK: save-method payment created; pay it before autopay");
}

async function createAutopayment(paymentMethodId: string): Promise<void> {
  const created = await createYooKassaApiPayment(
    apiConfig(),
    {
      amountValue: "2.00",
      amountCurrency: "RUB",
      capture: true,
      paymentMethodId,
      description: "Продлёнка: автоплатёж",
      metadata: {
        purpose: "prodlenka_autopay",
      },
    },
    crypto.randomUUID(),
  );

  logApiPayment("autopay", created);

  const fetched = await getYooKassaApiPayment(apiConfig(), created.id);
  logApiPayment("autopay_get", fetched);
}

async function inspectPayment(id: string): Promise<void> {
  const mcpPayment = await getYooKassaMcpPayment(mcpConfig(), id);
  logPayment("get_payment", mcpPayment);

  const apiPayment = await getYooKassaApiPayment(apiConfig(), id);
  logApiPayment("payment", apiPayment);

  const listed = await listYooKassaMcpPayments(mcpConfig(), 1);
  console.log(
    `[MCP] get_payments: ${listed.count} item(s), next_cursor: ${listed.hasNextCursor ? "yes" : "no"}`,
  );

  for (const payment of listed.items) {
    logPayment("list", payment);
  }
}

async function main(): Promise<void> {
  if (!["all", "api", "mcp", "create", "save", "autopay", "status"].includes(target)) {
    throw new Error(
      "Usage: npm run preflight -- [all|api|mcp|create|save|autopay <payment_method_id>|status <payment_id>]",
    );
  }

  let failed = false;

  if (target === "all" || target === "api") {
    try {
      await checkApi();
    } catch (error) {
      failed = true;
      console.error(`[API] FAIL: ${sanitizedError(error)}`);
    }
  }

  if (target === "all" || target === "mcp") {
    try {
      await checkMcp();
    } catch (error) {
      failed = true;
      console.error(`[MCP] FAIL: ${sanitizedError(error)}`);
    }
  }

  if (target === "create") {
    try {
      await createMcpPayment();
    } catch (error) {
      failed = true;
      console.error(`[MCP] FAIL: ${sanitizedError(error)}`);
    }
  }

  if (target === "save") {
    try {
      await createSaveMethodPayment();
    } catch (error) {
      failed = true;
      console.error(`[API] FAIL: ${sanitizedError(error)}`);
    }
  }

  if (target === "autopay") {
    const paymentMethodId = process.argv[3];

    if (!paymentMethodId) {
      throw new Error("Usage: npm run preflight -- autopay <payment_method_id>");
    }

    try {
      await createAutopayment(paymentMethodId);
    } catch (error) {
      failed = true;
      console.error(`[API] FAIL: ${sanitizedError(error)}`);
    }
  }

  if (target === "status") {
    const paymentId = process.argv[3];

    if (!paymentId) {
      throw new Error("Usage: npm run preflight -- status <payment_id>");
    }

    try {
      await inspectPayment(paymentId);
    } catch (error) {
      failed = true;
      console.error(`[STATUS] FAIL: ${sanitizedError(error)}`);
    }
  }

  if (failed) {
    process.exitCode = 1;
  }
}

try {
  await main();
} catch (error) {
  console.error(sanitizedError(error));
  process.exitCode = 1;
}
