export type YooKassaApiConfig = {
  shopId: string;
  secretKey: string;
  baseUrl: string;
};

type YooKassaApiCheckResult = {
  httpStatus: number;
  returnedPayments: number;
};

export type YooKassaApiPaymentSummary = {
  id: string;
  status: string;
  amountValue: string;
  amountCurrency: string;
  paid?: boolean;
  test?: boolean;
  confirmationType?: string;
  confirmationUrl?: string;
  paymentMethodType?: string;
  paymentMethodId?: string;
  paymentMethodSaved?: boolean;
  cancellationReason?: string;
  description?: string;
};

export type YooKassaApiCreatePaymentInput = {
  amountValue: string;
  amountCurrency: string;
  capture: boolean;
  description?: string;
  savePaymentMethod?: boolean;
  paymentMethodId?: string;
  returnUrl?: string;
  metadata?: Record<string, string>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function apiHeaders(config: YooKassaApiConfig): Record<string, string> {
  const credentials = Buffer.from(
    `${config.shopId}:${config.secretKey}`,
  ).toString("base64");

  return {
    Accept: "application/json",
    Authorization: `Basic ${credentials}`,
  };
}

function apiUrl(config: YooKassaApiConfig, path: string): URL {
  const baseUrl = config.baseUrl.replace(/\/+$/, "");
  return new URL(`${baseUrl}${path}`);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function networkError(error: unknown): Error {
  if (error instanceof Error) {
    const cause = error.cause;
    const code =
      isRecord(cause) && typeof cause.code === "string" ? cause.code : "";
    return new Error(
      `YooKassa API network error: ${error.message}${code ? ` (${code})` : ""}`,
    );
  }

  return new Error("YooKassa API network error");
}

async function apiFetch(url: URL, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    throw networkError(error);
  }
}

function apiError(status: number, payload: unknown): Error {
  if (isRecord(payload) && typeof payload.description === "string") {
    const code = typeof payload.code === "string" ? payload.code : "error";
    const parameter =
      typeof payload.parameter === "string" ? ` (${payload.parameter})` : "";
    return new Error(
      `YooKassa API HTTP ${status} ${code}${parameter}: ${payload.description}`,
    );
  }

  return new Error(`YooKassa API returned HTTP ${status}`);
}

function parseApiPayment(payload: unknown): YooKassaApiPaymentSummary {
  if (!isRecord(payload) || typeof payload.id !== "string" || typeof payload.status !== "string") {
    throw new Error("YooKassa API returned an unexpected payment object");
  }

  if (
    !isRecord(payload.amount) ||
    typeof payload.amount.value !== "string" ||
    typeof payload.amount.currency !== "string"
  ) {
    throw new Error("YooKassa API returned a payment without a usable amount");
  }

  const summary: YooKassaApiPaymentSummary = {
    id: payload.id,
    status: payload.status,
    amountValue: payload.amount.value,
    amountCurrency: payload.amount.currency,
  };

  if (typeof payload.paid === "boolean") {
    summary.paid = payload.paid;
  }

  if (typeof payload.test === "boolean") {
    summary.test = payload.test;
  }

  const description = optionalString(payload.description);

  if (description) {
    summary.description = description;
  }

  if (isRecord(payload.confirmation)) {
    const confirmationType = optionalString(payload.confirmation.type);
    const confirmationUrl = optionalString(payload.confirmation.confirmation_url);

    if (confirmationType) {
      summary.confirmationType = confirmationType;
    }

    if (confirmationUrl) {
      summary.confirmationUrl = confirmationUrl;
    }
  }

  if (isRecord(payload.payment_method)) {
    const paymentMethodType = optionalString(payload.payment_method.type);
    const paymentMethodId = optionalString(payload.payment_method.id);

    if (paymentMethodType) {
      summary.paymentMethodType = paymentMethodType;
    }

    if (paymentMethodId) {
      summary.paymentMethodId = paymentMethodId;
    }

    if (typeof payload.payment_method.saved === "boolean") {
      summary.paymentMethodSaved = payload.payment_method.saved;
    }
  }

  if (isRecord(payload.cancellation_details)) {
    const cancellationReason = optionalString(payload.cancellation_details.reason);

    if (cancellationReason) {
      summary.cancellationReason = cancellationReason;
    }
  }

  return summary;
}

async function readApiJson(
  response: Response,
): Promise<unknown> {
  return response.json().catch(() => null);
}

export async function checkYooKassaApi(
  config: YooKassaApiConfig,
): Promise<YooKassaApiCheckResult> {
  const url = apiUrl(config, "/payments");
  url.searchParams.set("limit", "1");

  const response = await apiFetch(url, {
    headers: apiHeaders(config),
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await readApiJson(response);

  if (!response.ok) {
    throw apiError(response.status, payload);
  }

  if (!isRecord(payload) || !Array.isArray(payload.items)) {
    throw new Error("YooKassa API returned an unexpected payments list");
  }

  return {
    httpStatus: response.status,
    returnedPayments: payload.items.length,
  };
}

export async function getYooKassaApiPayment(
  config: YooKassaApiConfig,
  id: string,
): Promise<YooKassaApiPaymentSummary> {
  const response = await apiFetch(apiUrl(config, `/payments/${id}`), {
    headers: apiHeaders(config),
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await readApiJson(response);

  if (!response.ok) {
    throw apiError(response.status, payload);
  }

  return parseApiPayment(payload);
}

export async function createYooKassaApiPayment(
  config: YooKassaApiConfig,
  input: YooKassaApiCreatePaymentInput,
  idempotenceKey: string,
): Promise<YooKassaApiPaymentSummary> {
  const body: Record<string, unknown> = {
    amount: {
      value: input.amountValue,
      currency: input.amountCurrency,
    },
    capture: input.capture,
  };

  if (input.description) {
    body.description = input.description;
  }

  if (input.savePaymentMethod) {
    body.save_payment_method = true;
  }

  if (input.paymentMethodId) {
    body.payment_method_id = input.paymentMethodId;
  } else {
    if (!input.returnUrl) {
      throw new Error("YooKassa API redirect payment requires return_url");
    }

    body.confirmation = {
      type: "redirect",
      return_url: input.returnUrl,
    };
  }

  if (input.metadata) {
    body.metadata = input.metadata;
  }

  const response = await apiFetch(apiUrl(config, "/payments"), {
    method: "POST",
    headers: {
      ...apiHeaders(config),
      "Content-Type": "application/json",
      "Idempotence-Key": idempotenceKey,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await readApiJson(response);

  if (!response.ok) {
    throw apiError(response.status, payload);
  }

  if (!isRecord(payload) || typeof payload.id !== "string") {
    throw new Error("YooKassa API create payment returned no payment_id; not retrying");
  }

  return parseApiPayment(payload);
}
