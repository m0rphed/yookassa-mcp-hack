import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { envWithDefault, requiredEnv } from "./config.js";
import {
  applyVerifiedPayment,
  handleCustomerMessage,
  listCases,
  pollPendingRecoveries,
  showCase,
  simulateFailedAutopay,
} from "./kernel/cases.js";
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

app.get("/healthz", (c) => c.json({ ok: true }));

app.get("/api/cases", async (c) => {
  const cases = await listCases();
  return c.json({ cases });
});

app.get("/api/cases/:id", async (c) => {
  try {
    return c.json(await showCase(c.req.param("id")));
  } catch {
    return c.json({ error: "Case not found" }, 404);
  }
});

app.post("/api/cases/:id/messages", async (c) => {
  const body: unknown = await c.req.json().catch(() => null);
  const text =
    isRecord(body) && typeof body.text === "string" ? body.text.trim() : "";
  if (!text) {
    return c.json({ error: "text required" }, 400);
  }

  try {
    return c.json(await handleCustomerMessage(c.req.param("id"), text));
  } catch {
    return c.json({ error: "Case not found" }, 404);
  }
});

app.post("/api/demo/fail-autopay", async (c) => {
  try {
    return c.json(await simulateFailedAutopay());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[demo] fail-autopay: ${message}`);
    return c.json({ error: message }, 500);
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

app.use("/*", serveStatic({ root: "./dist/public" }));
app.get("*", serveStatic({ path: "./dist/public/index.html" }));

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
