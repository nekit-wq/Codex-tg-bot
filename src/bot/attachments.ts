import { constants } from "node:fs";
import { mkdir, mkdtemp, open, readdir, rm, rmdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { InputFile, type Api } from "grammy";

const DOWNLOAD_LIMIT = 20 * 1024 * 1024;
const UPLOAD_LIMIT = 50 * 1024 * 1024;
const MAX_OUTGOING_FILES = 10;

export async function downloadAttachment(api: Api, token: string, fileId: string): Promise<Buffer> {
  const file = await api.getFile(fileId);
  if (!file.file_path) throw new Error("Telegram не вернул путь к файлу.");
  if ((file.file_size ?? 0) > DOWNLOAD_LIMIT) throw new Error("Файл превышает лимит загрузки Telegram в 20 МБ.");
  const url = new URL("https://api.telegram.org");
  url.pathname = `/file/bot${token}/${file.file_path}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000), redirect: "error" });
  if (!response.ok || !response.body) throw new Error(`Telegram HTTP ${response.status}`);

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return Buffer.concat(chunks, size);
      size += chunk.value.length;
      if (size > DOWNLOAD_LIMIT) {
        await reader.cancel();
        throw new Error("Файл превышает лимит загрузки Telegram в 20 МБ.");
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function saveAttachment(dataDir: string, name: string, bytes: Buffer): Promise<string> {
  const downloads = join(dataDir, "downloads");
  await mkdir(downloads, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(downloads, "file-"));
  const safe = basename(name.replaceAll("\\", "/"))
    .replace(/[^\p{L}\p{N} ._-]/gu, "_").replace(/^\.+/, "").trim().slice(0, 100) || "file";
  const path = join(dir, safe);
  try {
    await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
    return path;
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

export async function createOutbox(dataDir: string): Promise<string> {
  const root = join(dataDir, "outbox");
  await mkdir(root, { recursive: true, mode: 0o700 });
  return mkdtemp(join(root, "turn-"));
}

/** Send only files staged for this turn. Keep failed uploads for recovery. */
export async function sendOutbox(api: Api, chatId: number, dir: string, replyTo?: number): Promise<number> {
  const entries = await readdir(dir, { withFileTypes: true });
  let failed = 0;
  let sent = 0;
  for (const entry of entries) {
    if (!entry.isFile() || sent >= MAX_OUTGOING_FILES) {
      failed++;
      continue;
    }
    const path = join(dir, entry.name);
    try {
      const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const info = await file.stat();
        if (!info.isFile() || info.size === 0 || info.size > UPLOAD_LIMIT) {
          failed++;
          continue;
        }
        const stream = file.createReadStream({ autoClose: false, end: info.size - 1 });
        try {
          await api.sendDocument(chatId, new InputFile(stream, entry.name), {
            reply_parameters: replyTo === undefined ? undefined : {
              message_id: replyTo, allow_sending_without_reply: true,
            },
          });
        } finally {
          stream.destroy();
        }
      } finally {
        await file.close();
      }
    } catch {
      failed++;
      continue;
    }
    sent++;
    await rm(path, { force: true }).catch(() => {});
  }
  return failed;
}

export async function discardEmptyOutbox(dir: string): Promise<void> {
  await rmdir(dir).catch(() => {});
}
