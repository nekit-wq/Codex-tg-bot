import type { Api } from "grammy";
import { sendCommand } from "../bot/command-card.js";
import { safeSend } from "../bot/telegram-io.js";
import { chunkMarkdown } from "../render/chunk.js";
import { toTelegramMarkdown } from "../render/markdown.js";
import { extractProgress } from "../render/progress.js";

/** Queue whole Codex items in arrival order, even while Telegram is busy. */
export class CompactStreamer {
  private text = "";
  private work = false;
  private pending = Promise.resolve();

  constructor(private api: Api, private chat: number, private replyTo?: number) {}

  get hasOutput() { return this.work || !!this.text.trim(); }
  setFooter(_footer: string) {}
  completeFallback() {}
  appendThought(_text: string) { this.work = true; }

  appendOutput(delta: string) {
    this.text += delta;
  }

  finishMessage() {
    const text = extractProgress(this.text).cleaned;
    this.text = "";
    if (text) this.enqueue(text);
  }

  addTool(label: string, command?: string) {
    this.finishMessage();
    this.enqueue(label, command);
  }

  private enqueue(text: string, command?: string) {
    this.work = true;
    const extra = this.replyTo === undefined ? {} : {
      reply_parameters: { message_id: this.replyTo, allow_sending_without_reply: true },
    };
    this.pending = this.pending.then(async () => {
      if (command) return sendCommand(this.api, this.chat, text, command, extra);
      const plain = chunkMarkdown(text);
      for (const [i, chunk] of chunkMarkdown(toTelegramMarkdown(text)).entries()) {
        await safeSend(this.api, this.chat, chunk, plain[i] ?? chunk, extra);
      }
    }).catch(() => { /* An unavailable message must not block later replies. */ });
  }

  async finalize() {
    this.finishMessage();
    await this.pending;
  }
}
