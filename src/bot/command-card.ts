import { InlineKeyboard, type Api, type Bot } from "grammy";
import { safeSend } from "./telegram-io.js";
import { toTelegramMarkdown } from "../render/markdown.js";

interface Card {
  label: string;
  pages: string[];
}

const cards = new Map<string, Card>();
const MAX_CARDS = 300;
const MAX_CHARS = 2_000_000;
let stored = 0;

export function commandPages(command: string): string[] {
  const clean = command
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, "[скрыто]")
    .replace(/(https?:\/\/)[^\s/@]+@/gi, "$1…@")
    .replace(/\b(?:sk-[\w-]{15,}|gh[pousr]_[\w]{15,}|github_pat_[\w]+|\d{6,}:[\w-]{30,})/g, "[скрыто]")
    .replace(/(\bbearer\s+)[^\s'"]+/gi, "$1[скрыто]")
    .replace(/((?:[\w-]{0,64}(?:token|password|passwd|secret|api[_-]?key)|authorization)["']?\s*(?:[:=]\s*|\s+))(?:"[^"]*"|'[^']*'|[^\s;&|]+)/gi, "$1[скрыто]");
  return clean.match(/[\s\S]{1,1900}/gu) ?? [];
}

function collapsed() {
  return new InlineKeyboard().text("Показать", "cmd:0");
}

export async function sendCommand(api: Api, chat: number, label: string, command: string, extra: Record<string, unknown>) {
  const pages = commandPages(command);
  const expandable = pages.length > 0 && command.length <= MAX_CHARS;
  const id = await safeSend(api, chat, toTelegramMarkdown(label), label, {
    ...extra, ...(expandable ? { reply_markup: collapsed() } : {}),
  });
  if (!id || !expandable) return;
  cards.set(`${chat}:${id}`, { label, pages });
  stored += pages.join("").length;
  while (cards.size > MAX_CARDS || stored > MAX_CHARS) {
    const key = cards.keys().next().value!;
    stored -= cards.get(key)!.pages.join("").length;
    cards.delete(key);
  }
}

export function registerCommandCards(bot: Bot): void {
  bot.callbackQuery(/^cmd:(hide|\d+)$/, async (ctx) => {
    const message = ctx.callbackQuery.message;
    const card = message && cards.get(`${message.chat.id}:${message.message_id}`);
    const action = ctx.match[1]!;
    if (action === "hide" && message && "text" in message) {
      const label = card?.label ?? message.text?.split("\n")[0];
      if (!label) return void ctx.answerCallbackQuery();
      await ctx.answerCallbackQuery();
      await ctx.editMessageText(label, { reply_markup: card ? collapsed() : undefined });
      return;
    }
    const index = Number(action);
    const page = card?.pages[index];
    if (!card || !page) {
      await ctx.answerCallbackQuery({ text: "Текст команды больше недоступен." });
      return;
    }
    await ctx.answerCallbackQuery();
    const kb = new InlineKeyboard();
    if (index > 0) kb.text("←", `cmd:${index - 1}`);
    kb.text("Скрыть", "cmd:hide");
    if (index + 1 < card.pages.length) kb.text("→", `cmd:${index + 1}`);
    const counter = card.pages.length > 1 ? `\n${index + 1} / ${card.pages.length}` : "";
    const header = card.label + counter + "\n\n";
    await ctx.editMessageText(header + page, {
      entities: [{ type: "pre", language: "bash", offset: header.length, length: page.length }],
      reply_markup: kb,
      link_preview_options: { is_disabled: true },
    });
  });
}
