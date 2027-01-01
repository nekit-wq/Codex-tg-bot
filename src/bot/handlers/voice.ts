/** Download audio, show its transcript, and pass both to Codex. */
import { InputFile, type Bot, type Context } from "grammy";
import { textPrompt } from "../../app/types.js";
import { createLogger } from "../../logger.js";
import { downloadAttachment, saveAttachment } from "../attachments.js";
import type { BotDeps } from "../deps.js";
import { extractReplyContext } from "../reply-context.js";

const log = createLogger("voice");

const AUDIO_TYPES: Record<string, string> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  webm: "audio/webm",
  aiff: "audio/aiff",
  wma: "audio/x-ms-wma",
};

export function registerVoice(bot: Bot, deps: BotDeps): void {
  const handle = async (ctx: Context, fileId: string, mime: string, name: string): Promise<void> => {
    const chatId = ctx.chat!.id;
    if (deps.wizard.isActive(chatId)) {
      await ctx.reply("Завершите настройку задачи или отправьте /cancel перед отправкой аудио.");
      return;
    }

    await ctx.replyWithChatAction("typing").catch(() => {});
    let bytes: Buffer;
    let path: string;
    try {
      bytes = await downloadAttachment(ctx.api, deps.cfg.token, fileId);
      path = await saveAttachment(deps.cfg.dataDir, name, bytes);
    } catch (error) {
      log.warn("audio download or save failed:", (error as Error).message);
      await ctx.reply("❌ Не удалось скачать или сохранить аудио. Лимит загрузки Telegram — 20 МБ.");
      return;
    }

    let transcript = "";
    if (deps.stt.enabled) {
      try {
        transcript = await deps.stt.transcribe(bytes, mime, name);
        if (!transcript) await ctx.reply("🎙 Речь не распознана. Передаю Codex оригинал.");
      } catch (error) {
        log.warn("transcription failed:", (error as Error).message);
        await ctx.reply("❌ Сервис распознавания не обработал аудио. Передаю Codex оригинал.");
      }
    } else {
      await ctx.reply("🎙 Расшифровка не настроена. Передаю Codex оригинал.");
    }

    if (transcript) {
      try {
        const preview = `🎙 ${transcript}`;
        if (preview.length <= 4096) await ctx.reply(preview);
        else await ctx.replyWithDocument(new InputFile(Buffer.from(transcript), "transcript.txt"), {
          caption: "🎙 Расшифровка аудио",
        });
      } catch (error) {
        log.warn("could not display transcript:", (error as Error).message);
      }
    }

    const caption = ctx.message && "caption" in ctx.message ? ctx.message.caption : undefined;
    const prompt = [caption, transcript, `Оригинал аудио: ${path}`].filter(Boolean).join("\n\n");
    try {
      const outcome = await deps.registry.get(chatId).submit(
        textPrompt(prompt, ctx.message?.message_id, extractReplyContext(ctx)),
      );
      if (outcome === "queued") await ctx.reply("📥 Запрос в очереди и запустится после текущего.");
    } catch (error) {
      log.warn("audio submit failed:", (error as Error).message);
      await ctx.reply("❌ Не удалось передать аудио Codex.");
    }
  };

  bot.on("message:voice", (ctx) => {
    const voice = ctx.message.voice;
    return handle(ctx, voice.file_id, voice.mime_type || "audio/ogg", "voice.ogg");
  });
  bot.on("message:audio", (ctx) => {
    const audio = ctx.message.audio;
    const ext = Object.keys(AUDIO_TYPES).find((key) => AUDIO_TYPES[key] === audio.mime_type) ?? "mp3";
    return handle(ctx, audio.file_id, audio.mime_type || "audio/mpeg", audio.file_name || `audio.${ext}`);
  });
  bot.on("message:video_note", (ctx) => handle(ctx, ctx.message.video_note.file_id, "video/mp4", "note.mp4"));
  bot.on("message:document", (ctx, next) => {
    const doc = ctx.message.document;
    const extension = doc.file_name?.split(".").pop()?.toLowerCase() ?? "";
    const knownMime = Object.hasOwn(AUDIO_TYPES, extension) ? AUDIO_TYPES[extension] : undefined;
    const mime = doc.mime_type?.startsWith("audio/") ? doc.mime_type : knownMime;
    if (!mime) return next();
    return handle(ctx, doc.file_id, mime, doc.file_name || "audio");
  });
}
