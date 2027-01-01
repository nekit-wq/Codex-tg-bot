/** Download documents, preserve the original, and inline readable text. */
import type { Bot } from "grammy";
import { textPrompt } from "../../app/types.js";
import { createLogger } from "../../logger.js";
import type { BotDeps } from "../deps.js";
import {
  decodeText,
  formatBinaryFilePrompt,
  formatTextFilePrompt,
  looksLikeText,
} from "../file-ingest.js";
import { downloadAttachment, saveAttachment } from "../attachments.js";
import { extractReplyContext } from "../reply-context.js";

const log = createLogger("document");

export function registerDocuments(bot: Bot, deps: BotDeps): void {
  bot.on("message:document", async (ctx) => {
    const doc = ctx.message.document;
    // Image documents are downloaded & attached by the photo handler; it only
    // forwards non-image documents here. This guard is a defensive no-op.
    if (doc.mime_type?.startsWith("image/")) return;

    const chatId = ctx.chat.id;
    if (deps.wizard.isActive(chatId)) {
      await ctx.reply("Завершите настройку задачи или отправьте /cancel перед отправкой файлов.");
      return;
    }

    const name = doc.file_name?.trim() || "file";
    await ctx.replyWithChatAction("typing").catch(() => {});

    let buf: Buffer;
    let savedPath: string;
    try {
      buf = await downloadAttachment(ctx.api, deps.cfg.token, doc.file_id);
      savedPath = await saveAttachment(deps.cfg.dataDir, name, buf);
    } catch (error) {
      log.warn("document download or save failed:", (error as Error).message);
      await ctx.reply(`❌ Не удалось скачать или сохранить «${name}». Лимит загрузки Telegram — 20 МБ.`);
      return;
    }

    const caption = ctx.message.caption ?? "";
    const quoted = extractReplyContext(ctx);
    const replyTo = ctx.message.message_id;
    let promptText: string;
    if (looksLikeText(buf, doc.mime_type, name)) {
      const full = decodeText(buf);
      const max = deps.cfg.docMaxChars;
      const truncated = max > 0 && full.length > max;
      const content = truncated ? full.slice(0, max) : full;
      promptText = `${formatTextFilePrompt(name, content, caption, truncated)}\n\nOriginal attachment path: ${savedPath}`;
    } else {
      promptText = formatBinaryFilePrompt(name, doc.mime_type, buf.length, caption, savedPath);
    }

    try {
      const rt = deps.registry.get(chatId);
      const outcome = await rt.submit(textPrompt(promptText, replyTo, quoted));
      if (outcome === "queued") {
        await ctx.reply(`\u{1F4E5} «${name}» в очереди. Запрос запустится после текущего.`);
      }
    } catch (e) {
      log.warn(`submit failed for "${name}":`, (e as Error).message);
      await ctx.reply(`\u274C Не удалось обработать "${name}": ${(e as Error).message}`);
    }
  });
}
