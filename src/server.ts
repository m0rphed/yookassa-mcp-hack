import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { envWithDefault, requiredEnv } from "./config.js";
import {
  applyVerifiedPayment,
  handleCustomerMessage,
  listCases,
  pollPendingRecoveries,
  showCase,
} from "./kernel/cases.js";
import type { CaseRecord, Obligation } from "./kernel/types.js";
import { getYooKassaApiPayment } from "./yookassa-api.js";

const app = new Hono();
const webhookPath = envWithDefault(
  "YOOKASSA_WEBHOOK_PATH",
  "/api/webhooks/yookassa",
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

app.use("*", async (c, next) => {
  const ip =
    c.req.header("x-forwarded-for") ??
    c.req.header("x-real-ip") ??
    "unknown";
  console.log(
    `[http] ${c.req.method} ${c.req.path} ip=${ip} ua=${c.req.header("user-agent") ?? "-"}`,
  );
  await next();
});

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderCase(caseRecord: CaseRecord, obligation?: Obligation): string {
  const consent = obligation
    ? obligation.consent.autopayAllowed
      ? "автоплатёж разрешён"
      : "автоплатёж выключен"
    : "";
  const amount = obligation
    ? `${obligation.amountValue} ${obligation.amountCurrency}`
    : "";
  const attempts = caseRecord.attempts
    .map((attempt) => {
      const reason = attempt.cancellationReason
        ? ` · ${attempt.cancellationReason}`
        : "";
      const link = attempt.confirmationUrl
        ? ` · <a href="${escapeHtml(attempt.confirmationUrl)}">оплатить</a>`
        : "";
      return `<li>${escapeHtml(attempt.purpose)} · ${escapeHtml(attempt.channel)} · ${escapeHtml(attempt.status)}${escapeHtml(reason)}${link}</li>`;
    })
    .join("");
  const events = caseRecord.events
    .map(
      (event) =>
        `<li><time>${escapeHtml(event.at)}</time> ${escapeHtml(event.type)} — ${escapeHtml(event.detail)}</li>`,
    )
    .join("");
  const message = caseRecord.customerMessage
    ? `<p>Сообщение: ${escapeHtml(caseRecord.customerMessage)}</p>`
    : "";
  const access = caseRecord.accessRestoredAt
    ? `<p>Доступ восстановлен: ${escapeHtml(caseRecord.accessRestoredAt)}</p>`
    : "";

  return `<!doctype html><meta charset=utf-8><title>Продлёнка · кейс</title>
<style>body{font:16px/1.4 sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem}time{color:#555}</style>
<h1>Кейс ${escapeHtml(caseRecord.status)}</h1>
<p>${escapeHtml(amount)} · ${escapeHtml(consent)}</p>
${message}${access}
<h2>Попытки</h2><ul>${attempts}</ul>
<h2>Написать клиенту</h2>
<form method="post" action="/cases/${escapeHtml(caseRecord.id)}/message">
<textarea name="text" rows="3" style="width:100%" placeholder="Не списывайте автоматически, оплачу сам"></textarea>
<p><button type="submit">Разобрать намерение</button></p>
</form>
<h2>Лента</h2><ul>${events}</ul>`;
}

app.get("/healthz", (c) => c.json({ ok: true }));

app.get("/", async (c) => {
  const cases = await listCases();
  const items = cases
    .map(
      (item) =>
        `<li><a href="/cases/${escapeHtml(item.id)}">${escapeHtml(item.status)}</a> ${escapeHtml(item.id)}</li>`,
    )
    .join("");
  return c.html(
    `<!doctype html><meta charset=utf-8><title>Продлёнка</title>
<style>body{font:16px/1.4 sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem}</style>
<h1>Продлёнка</h1><ul>${items || "<li>Кейсов нет</li>"}</ul>`,
  );
});

app.get("/cases/:id", async (c) => {
  try {
    const { caseRecord, obligation } = await showCase(c.req.param("id"));
    return c.html(renderCase(caseRecord, obligation));
  } catch {
    return c.text("Case not found", 404);
  }
});

app.post("/cases/:id/message", async (c) => {
  const id = c.req.param("id");
  const contentType = c.req.header("content-type") ?? "";
  let text = "";

  if (contentType.includes("application/json")) {
    const body: unknown = await c.req.json().catch(() => null);
    if (isRecord(body) && typeof body.text === "string") {
      text = body.text;
    }
  } else {
    const body = await c.req.parseBody();
    if (typeof body.text === "string") {
      text = body.text;
    }
  }

  text = text.trim();
  if (!text) {
    return c.text("text required", 400);
  }

  try {
    const { caseRecord, intent } = await handleCustomerMessage(id, text);
    const accept = c.req.header("accept") ?? "";
    if (accept.includes("application/json")) {
      return c.json({
        intent: intent.intent,
        summary: intent.summary,
        status: caseRecord.status,
      });
    }
    return c.redirect(`/cases/${id}`);
  } catch {
    return c.text("Case not found", 404);
  }
});

app.on(["GET", "POST"], "/api/payments/return", (c) =>
  c.html(
    "<!doctype html><meta charset=utf-8><title>Продлёнка</title><p>Оплата принята. Это окно можно закрыть.</p>",
  ),
);

app.post(webhookPath, async (c) => {
  const payload: unknown = await c.req.json().catch(() => null);

  if (!isRecord(payload) || typeof payload.event !== "string") {
    return c.json({ error: "invalid notification" }, 400);
  }

  const object = isRecord(payload.object) ? payload.object : {};
  const paymentId = typeof object.id === "string" ? object.id : "";
  const notifiedStatus = typeof object.status === "string" ? object.status : "";

  console.log(
    `[webhook] ${payload.event} id=${paymentId || "none"} notified=${notifiedStatus || "none"}`,
  );

  if (paymentId) {
    try {
      const payment = await getYooKassaApiPayment(
        {
          shopId: requiredEnv("YOOKASSA_SHOP_ID"),
          secretKey: requiredEnv("YOOKASSA_SECRET_KEY"),
          baseUrl: envWithDefault(
            "YOOKASSA_API_BASE_URL",
            "https://api.yookassa.ru/v3",
          ),
        },
        paymentId,
      );
      console.log(
        `[webhook] verified ${payment.id} ${payment.status} paid=${payment.paid ?? "?"} reason=${payment.cancellationReason ?? "none"}`,
      );
      await applyVerifiedPayment(payment, payload.event, notifiedStatus);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[webhook] verify failed: ${message}`);
    }
  }

  return c.json({ ok: true });
});

const hostname = envWithDefault("HOST", "127.0.0.1");
const port = Number(envWithDefault("PORT", "3000"));

serve({ fetch: app.fetch, hostname, port }, (info) => {
  console.log(`[http] ${hostname}:${info.port}`);
});

const pollMs = Number(envWithDefault("RECOVERY_POLL_MS", "15000"));
setInterval(() => {
  void pollPendingRecoveries()
    .then((paymentIds) => {
      if (paymentIds.length > 0) {
        console.log(`[poll] synced ${paymentIds.join(", ")}`);
      }
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[poll] FAIL: ${message}`);
    });
}, pollMs);
