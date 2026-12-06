import type { CasePayload, CaseRecord } from "./types";

async function readJson<T>(response: Response): Promise<T> {
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload &&
      typeof payload === "object" &&
      "error" in payload &&
      typeof payload.error === "string"
        ? payload.error
        : `HTTP ${response.status}`;
    throw new Error(message);
  }
  return payload as T;
}

export async function listCases(): Promise<CaseRecord[]> {
  const payload = await readJson<{ cases: CaseRecord[] }>(
    await fetch("/api/cases"),
  );
  return payload.cases;
}

export async function getCase(id: string): Promise<CasePayload> {
  return readJson<CasePayload>(await fetch(`/api/cases/${id}`));
}

export async function sendMessage(
  id: string,
  text: string,
): Promise<CasePayload> {
  return readJson<CasePayload>(
    await fetch(`/api/cases/${id}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }),
  );
}

export async function simulateFailedAutopay(): Promise<CasePayload> {
  return readJson<CasePayload>(
    await fetch("/api/demo/fail-autopay", { method: "POST" }),
  );
}
