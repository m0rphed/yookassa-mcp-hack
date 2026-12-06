import {
  BearerAuth,
  Client,
} from "@prefecthq/fastmcp-ts/client";

type YooKassaMcpConfig = {
  token: string;
  url: string;
};

export type YooKassaMcpPayment = {
  id: string;
  status: string;
  amountValue: string;
  amountCurrency: string;
  confirmationUrl?: string;
  description?: string;
  paymentMethod?: string;
  createdAt?: string;
};

export type YooKassaMcpPaymentsCheck = {
  count: number;
  hasNextCursor: boolean;
  items: YooKassaMcpPayment[];
};

export type YooKassaMcpCreatePaymentInput = {
  amountValue: string;
  amountCurrency: string;
  description?: string;
};

const maxErrorDetail = 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function compactJson(value: unknown): string {
  try {
    const json = JSON.stringify(value);
    return json.length <= maxErrorDetail ? json : `${json.slice(0, maxErrorDetail)}…`;
  } catch {
    return "[unserializable]";
  }
}

function textFromContent(content: unknown): string | undefined {
  if (!Array.isArray(content)) {
    return undefined;
  }

  const texts = content.flatMap((block) => {
    if (isRecord(block) && block.type === "text" && typeof block.text === "string") {
      return [block.text];
    }

    return [];
  });

  return texts.length > 0 ? texts.join("\n") : undefined;
}

function mcpToolError(
  toolName: string,
  result: { content?: unknown; structuredContent?: unknown },
): Error {
  const details: string[] = [];
  const text = textFromContent(result.content);

  if (text) {
    details.push(text);
  }

  if (result.structuredContent != null) {
    details.push(compactJson(result.structuredContent));
  }

  if (details.length === 0 && result.content != null) {
    details.push(compactJson(result.content));
  }

  const suffix = details.length > 0 ? `: ${details.join(" | ")}` : "";
  return new Error(`MCP ${toolName} returned an error${suffix}`);
}

function optionalString(
  value: unknown,
): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function parsePayment(item: unknown, source: string): YooKassaMcpPayment {
  if (!isRecord(item) || typeof item.id !== "string" || typeof item.status !== "string") {
    throw new Error(
      `MCP ${source} returned a payment with an unexpected shape: ${compactJson(item)}`,
    );
  }

  if (
    !isRecord(item.amount) ||
    typeof item.amount.value !== "string" ||
    typeof item.amount.currency !== "string"
  ) {
    throw new Error(
      `MCP ${source} returned a payment without a usable amount: ${compactJson(item)}`,
    );
  }

  const payment: YooKassaMcpPayment = {
    id: item.id,
    status: item.status,
    amountValue: item.amount.value,
    amountCurrency: item.amount.currency,
  };
  const confirmationUrl = optionalString(item.confirmation_url);
  const description = optionalString(item.description);
  const paymentMethod = optionalString(item.payment_method);
  const createdAt = optionalString(item.created_at);

  if (confirmationUrl) {
    payment.confirmationUrl = confirmationUrl;
  }

  if (description) {
    payment.description = description;
  }

  if (paymentMethod) {
    payment.paymentMethod = paymentMethod;
  }

  if (createdAt) {
    payment.createdAt = createdAt;
  }

  return payment;
}

async function callMcpTool(
  client: Client,
  toolName: string,
  args?: Record<string, unknown>,
): Promise<unknown> {
  const result = await client.callToolRaw(toolName, args);

  if (result.isError) {
    throw mcpToolError(toolName, result);
  }

  if (result.structuredContent != null) {
    return result.structuredContent;
  }

  const text = textFromContent(result.content);

  if (text) {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new Error(
        `MCP ${toolName} returned unstructured text instead of a payment object: ${text.slice(0, maxErrorDetail)}`,
      );
    }
  }

  throw new Error(`MCP ${toolName} returned an empty result`);
}

async function connectYooKassaMcp(config: YooKassaMcpConfig) {
  return Client.connect(config.url, {
    auth: new BearerAuth(config.token),
    defaultOptions: {
      timeout: 30,
    },
    // mcp.yookassa.ru answers the automatic protocol probe with HTTP 500.
    versionNegotiation: {
      mode: "legacy",
    },
  });
}

export async function listYooKassaMcpTools(config: YooKassaMcpConfig) {
  const client = await connectYooKassaMcp(config);

  try {
    return await client.listTools();
  } finally {
    await client.close();
  }
}

export async function listYooKassaMcpPayments(
  config: YooKassaMcpConfig,
  limit = 1,
): Promise<YooKassaMcpPaymentsCheck> {
  const client = await connectYooKassaMcp(config);

  try {
    const payload = await callMcpTool(client, "get_payments", { limit });

    if (!isRecord(payload) || !Array.isArray(payload.items)) {
      throw new Error(
        `MCP get_payments returned an unexpected list payload: ${compactJson(payload)}`,
      );
    }

    return {
      count: payload.items.length,
      hasNextCursor:
        typeof payload.next_cursor === "string" && payload.next_cursor.length > 0,
      items: payload.items.map((item) => parsePayment(item, "get_payments")),
    };
  } finally {
    await client.close();
  }
}

export async function createYooKassaMcpPayment(
  config: YooKassaMcpConfig,
  input: YooKassaMcpCreatePaymentInput,
): Promise<YooKassaMcpPayment> {
  const client = await connectYooKassaMcp(config);

  try {
    const args: Record<string, unknown> = {
      amount: {
        value: input.amountValue,
        currency: input.amountCurrency,
      },
    };

    if (input.description) {
      args.description = input.description;
    }

    const payload = await callMcpTool(client, "create_payment", args);

    if (!isRecord(payload) || typeof payload.id !== "string") {
      throw new Error(
        `MCP create_payment returned no payment_id; not retrying: ${compactJson(payload)}`,
      );
    }

    return parsePayment(payload, "create_payment");
  } finally {
    await client.close();
  }
}

export async function getYooKassaMcpPayment(
  config: YooKassaMcpConfig,
  id: string,
): Promise<YooKassaMcpPayment> {
  const client = await connectYooKassaMcp(config);

  try {
    const payload = await callMcpTool(client, "get_payment", { id });
    return parsePayment(payload, "get_payment");
  } finally {
    await client.close();
  }
}
