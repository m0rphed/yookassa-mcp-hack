import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { envWithDefault } from "../config.js";
import type { StoreData } from "./types.js";

function storePath(): string {
  return join(envWithDefault("DATA_DIR", "data"), "store.json");
}

function emptyStore(): StoreData {
  return {
    obligations: [],
    cases: [],
    webhookReceipts: [],
  };
}

export async function withStore<T>(
  fn: (store: StoreData) => Promise<T> | T,
): Promise<T> {
  const path = storePath();
  await mkdir(dirname(path), { recursive: true });

  let store = emptyStore();
  try {
    store = JSON.parse(await readFile(path, "utf8")) as StoreData;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      throw error;
    }
  }

  const result = await fn(store);
  const tempPath = `${path}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(store, null, 2)}\n`, "utf8");
  await rename(tempPath, path);
  return result;
}
