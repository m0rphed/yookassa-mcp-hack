import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router";
import { getCase, sendMessage, simulateFailedAutopay } from "../api";
import type { CaseEvent, CasePayload } from "../types";

type ChatBubble = {
  side: "start" | "end";
  text: string;
};

function statusLabel(status: string): string {
  if (status === "waiting_payment") {
    return "ждёт оплату";
  }
  if (status === "resolved") {
    return "доступ восстановлен";
  }
  if (status === "manual_review") {
    return "ручной разбор";
  }
  return "открыт";
}

function eventTitle(type: string): string {
  if (type === "imported_failed_autopay") {
    return "Отказ автоплатежа";
  }
  if (type === "customer_message") {
    return "Сообщение клиента";
  }
  if (type === "intent_classified") {
    return "Намерение";
  }
  if (type === "consent_revoked") {
    return "Согласие снято";
  }
  if (type === "recovery_created") {
    return "MCP-ссылка";
  }
  if (type === "access_restored") {
    return "Доступ восстановлен";
  }
  if (type === "payment_verified") {
    return "Проверка платежа";
  }
  return type;
}

function chatFromEvents(events: CaseEvent[]): ChatBubble[] {
  const bubbles: ChatBubble[] = [];
  for (const event of events) {
    if (event.type === "customer_message") {
      bubbles.push({ side: "end", text: event.detail });
    } else if (event.type === "intent_classified") {
      const sep = event.detail.indexOf(": ");
      bubbles.push({
        side: "start",
        text: sep >= 0 ? event.detail.slice(sep + 2) : event.detail,
      });
    } else if (event.type === "consent_revoked") {
      bubbles.push({ side: "start", text: "Согласие на автоплатёж снято." });
    } else if (event.type === "recovery_created") {
      bubbles.push({
        side: "start",
        text: "Собрал ссылку на оплату через MCP. Автоплатёж не включаю.",
      });
    } else if (event.type === "access_restored") {
      bubbles.push({
        side: "start",
        text: "Оплата подтверждена. Доступ восстановлен, автосписания выключены.",
      });
    } else if (event.type === "recovery_skipped") {
      bubbles.push({ side: "start", text: event.detail });
    }
  }
  return bubbles;
}

export function Demo() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [payload, setPayload] = useState<CasePayload | null>(null);
  const [text, setText] = useState("Не списывайте автоматически, оплачу сам");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [failing, setFailing] = useState(false);

  useEffect(() => {
    if (!id) {
      setPayload(null);
      return;
    }
    const caseId = id;
    let cancelled = false;

    async function refresh() {
      try {
        const next = await getCase(caseId);
        if (!cancelled) {
          setPayload(next);
        }
      } catch (caught: unknown) {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : String(caught));
        }
      }
    }

    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, 5000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [id]);

  const recovery = payload?.caseRecord.attempts.find(
    (attempt) => attempt.purpose === "recovery" && attempt.status === "pending",
  );
  const bubbles = useMemo(
    () => (payload ? chatFromEvents(payload.caseRecord.events) : []),
    [payload],
  );

  async function onFailAutopay() {
    setFailing(true);
    setError("");
    try {
      const next = await simulateFailedAutopay();
      setPayload(next);
      await navigate(`/cases/${next.caseRecord.id}`);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setFailing(false);
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!payload || !text.trim()) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const next = await sendMessage(payload.caseRecord.id, text.trim());
      setPayload(next);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  const caseRecord = payload?.caseRecord;
  const obligation = payload?.obligation;

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <p className="text-sm uppercase tracking-wide text-base-content/60">
            Демо
          </p>
          <h1 className="text-4xl font-semibold">Продлёнка</h1>
          <p className="max-w-xl text-base-content/75">
            Отказ автоплатежа, чат клиента и восстановление через MCP на одном
            экране.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-neutral"
          disabled={failing}
          onClick={() => void onFailAutopay()}
        >
          {failing ? "Списываем 2 ₽…" : "Смоделировать отказ"}
        </button>
      </header>

      {error ? (
        <div role="alert" className="alert alert-error text-sm">
          {error}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-xl font-medium">Чат</h2>
            {caseRecord ? (
              <span className="badge badge-outline">
                {statusLabel(caseRecord.status)}
              </span>
            ) : (
              <span className="badge badge-ghost">нет кейса</span>
            )}
            {obligation ? (
              <span className="text-sm text-base-content/60">
                {obligation.amountValue} {obligation.amountCurrency} ·{" "}
                {obligation.consent.autopayAllowed
                  ? "автоплатёж включён"
                  : "автоплатёж выключен"}
              </span>
            ) : null}
          </div>

          {recovery?.confirmationUrl ? (
            <a
              className="btn btn-primary"
              href={recovery.confirmationUrl}
              target="_blank"
              rel="noreferrer"
            >
              Оплатить в ЮKassa
            </a>
          ) : null}

          {caseRecord?.accessRestoredAt ? (
            <div className="alert alert-success text-sm">
              Доступ восстановлен. Повторных автосписаний нет.
            </div>
          ) : null}

          <div className="min-h-72 rounded-2xl border border-base-300 bg-base-100 p-4">
            {!caseRecord ? (
              <p className="text-sm text-base-content/60">
                Сначала смоделируйте отказ — появится кейс, затем напишите как
                клиент.
              </p>
            ) : bubbles.length === 0 ? (
              <p className="text-sm text-base-content/60">
                Напишите: «Не списывайте автоматически, оплачу сам».
              </p>
            ) : (
              bubbles.map((bubble, index) => (
                <div
                  key={`${bubble.side}-${index}`}
                  className={`chat ${bubble.side === "end" ? "chat-end" : "chat-start"}`}
                >
                  <div
                    className={`chat-bubble ${bubble.side === "end" ? "chat-bubble-neutral" : ""}`}
                  >
                    {bubble.text}
                  </div>
                </div>
              ))
            )}
          </div>

          <form className="join w-full" onSubmit={(event) => void onSubmit(event)}>
            <input
              className="input join-item input-bordered w-full"
              value={text}
              placeholder="Сообщение клиента"
              disabled={!caseRecord || busy}
              onChange={(event) => setText(event.target.value)}
            />
            <button
              className="btn btn-neutral join-item"
              disabled={!caseRecord || busy}
              type="submit"
            >
              {busy ? "Думаю…" : "Отправить"}
            </button>
          </form>
        </section>

        <aside className="card border border-base-300 bg-base-100">
          <div className="card-body">
            <h2 className="card-title text-base">Лента</h2>
            {!caseRecord || caseRecord.events.length === 0 ? (
              <p className="text-sm text-base-content/60">
                Здесь будет цепочка решения: отказ → намерение → MCP → доступ.
              </p>
            ) : (
              <ol className="timeline timeline-vertical timeline-compact">
                {caseRecord.events.map((event) => (
                  <li key={`${event.at}-${event.type}`}>
                    <hr />
                    <div className="timeline-middle size-2 rounded-full bg-base-content/40" />
                    <div className="timeline-end mb-4">
                      <p className="text-xs text-base-content/50">
                        {new Date(event.at).toLocaleString("ru-RU")}
                      </p>
                      <p className="text-sm font-medium">{eventTitle(event.type)}</p>
                      <p className="text-sm text-base-content/70">{event.detail}</p>
                    </div>
                    <hr />
                  </li>
                ))}
              </ol>
            )}
          </div>
        </aside>
      </div>
    </main>
  );
}
