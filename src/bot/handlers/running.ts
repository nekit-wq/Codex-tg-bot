/**
 * /running — the sessions this chat controls. Tap one to switch to it; on
 * switch you see a header + the target's unread messages (what happened while
 * you were away) or its recent history the first time.
 */
import { type Bot, type Context, InlineKeyboard } from "grammy";
import type { RunningSession, SwitchResult } from "../chat-controller.js";
import type { BotDeps } from "../deps.js";
import type { HistoryEntry } from "../../sessions/types.js";
import { sessionList } from "./session-list.js";
import { jsonlMtimeMs, latestTopic, readFirstPrompt } from "../../sessions/history.js";
import { relTime } from "./session-card.js";
import { progressBar } from "../../render/progress.js";
import { refreshMenu } from "../menu/refresh.js";
import { sendMarkdownDoc } from "../telegram-io.js";

const UUID = "([0-9a-fA-F-]{36})";
const ROLE_ICON: Record<string, string> = {
  user: "\u{1F464}",
  assistant: "\u{1F916}",
  tool: "\u{1F527}",
  system: "\u2139\uFE0F",
};
const ENTRY_MAX = 700;
/** Max session cards to send for one /running (avoids flooding the chat). */
const CARD_LIMIT = 10;

function trunc(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "\u2026" : s;
}

/** Build a rich card (plain text, no MarkdownV2) + buttons for one controlled
 *  session: Switch / History / Close. */
function buildRunningCard(s: RunningSession, deps: BotDeps): { text: string; kb: InlineKeyboard } {
  const dot = s.foreground ? "\u25B6\uFE0F" : s.busy ? "\u{1F7E0}" : "\u26AA";
  const state = s.busy ? "работает" : "ожидает";

  let when = "новая";
  let prompt = "";
  if (s.sessionId) {
    const path = deps.store.jsonlPath(s.sessionId);
    const mtime = jsonlMtimeMs(path);
    if (mtime) when = relTime(new Date(mtime).toISOString());
    prompt = readFirstPrompt(path);
  }

  const meta = [when, state];
  if (s.busy) meta.push("\u23F3");
  if (s.unread > 0) meta.push(`${s.unread} \u{1F4EC} непрочитанных`);

  const lines = [
    `${dot} ${s.projectName}`,
    prompt ? `\u{1F4AC} \u201C${trunc(prompt, 120)}\u201D` : "\u{1F4AC} Пока нет сообщений",
    `\u{1F552} ${meta.join(" \u00B7 ")}`,
  ];
  if (s.progress !== undefined) lines.push(`\u{1F4C8} ${progressBar(s.progress)}`);
  if (s.sessionId) lines.push(`\u{1F194} ${s.sessionId.slice(0, 8)}`);

  const kb = new InlineKeyboard();
  if (!s.sessionId) {
    kb.text("\u23F3 запуск\u2026", "run:noop");
    return { text: lines.join("\n"), kb };
  }
  if (s.foreground) kb.text("\u25B6\uFE0F Текущая", "run:noop");
  else kb.text("\u{1F500} Переключиться", `run:switch:${s.sessionId}`);
  kb.text("\u{1F4DC} История", `hist:${s.sessionId}`).text("\u2716 Закрыть", `run:close:${s.sessionId}`);
  return { text: lines.join("\n"), kb };
}

export async function showRunning(ctx: Context, deps: BotDeps, page = 0): Promise<void> {
  await deps.ephemeral.open(ctx);
  const list = dedupeBySession(deps.registry.controller(ctx.chat!.id).list());
  if (list.length === 0) {
    await deps.ephemeral.reply(ctx, "В этом чате пока нет сессий. Выберите проект или отправьте /new.");
    return;
  }
  list.sort((a, b) => Number(b.foreground) - Number(a.foreground) || Number(b.busy) - Number(a.busy));
  const pages = Math.ceil(list.length / CARD_LIMIT);
  const p = Math.min(page, pages - 1);
  const shown = list.slice(p * CARD_LIMIT, (p + 1) * CARD_LIMIT);
  const { text, keyboard } = sessionList(`Сессии этого чата · ${list.length}`, shown.map(s => {
    const path = s.sessionId && deps.store.jsonlPath(s.sessionId);
    const time = path && jsonlMtimeMs(path);
    return {
      project: s.projectName, running: s,
      topic: path ? latestTopic(path) || readFirstPrompt(path) : "",
      updated: time ? new Date(time).toISOString() : undefined,
      callback: s.sessionId ? `run:detail:${s.sessionId}` : "run:starting",
    };
  }));
  if (pages > 1) {
    keyboard.row();
    if (p) keyboard.text("← Назад", `run:page:${p - 1}`);
    keyboard.text(`${p + 1}/${pages}`, "noop");
    if (p + 1 < pages) keyboard.text("Далее →", `run:page:${p + 1}`);
  }
  await deps.ephemeral.reply(ctx, text, { reply_markup: keyboard });
}

/** Collapse any cards that share a session id (defensive — the controller
 *  already prunes duplicate runtimes, but never show the same session twice). */
function dedupeBySession(list: RunningSession[]): RunningSession[] {
  const seen = new Set<string>();
  return list.filter((s) => {
    if (!s.sessionId) return true;
    if (seen.has(s.sessionId)) return false;
    seen.add(s.sessionId);
    return true;
  });
}

/** Switch the chat to a session and show its summary + unread. */
export async function switchAndShow(ctx: Context, deps: BotDeps, sessionId: string): Promise<void> {
  const res = await deps.registry.controller(ctx.chat!.id).switchTo(sessionId);
  if (!res) {
    await ctx.reply("Сессия не найдена. Возможно, она закрыта.");
    return;
  }
  await deliverSwitch(ctx, deps, res);
}

export function registerRunning(bot: Bot, deps: BotDeps): void {
  bot.command("running", (ctx) => showRunning(ctx, deps));

  bot.callbackQuery(/^run:page:(\d+)$/, async ctx => {
    await ctx.answerCallbackQuery();
    await showRunning(ctx, deps, Number(ctx.match[1]));
  });
  bot.callbackQuery("run:starting", ctx => ctx.answerCallbackQuery({ text: "Сессия запускается" }));
  bot.callbackQuery(new RegExp(`^run:detail:${UUID}$`), async ctx => {
    const s = deps.registry.controller(ctx.chat!.id).list().find(r => r.sessionId === ctx.match[1]);
    if (!s) return void await ctx.answerCallbackQuery({ text: "Сессия уже закрыта" });
    await ctx.answerCallbackQuery();
    const { text, kb } = buildRunningCard(s, deps);
    await deps.ephemeral.reply(ctx, text, { reply_markup: kb });
  });
  bot.callbackQuery("run:noop", (ctx) => ctx.answerCallbackQuery({ text: "Уже открыта" }));

  bot.callbackQuery(new RegExp(`^run:switch:${UUID}$`), async (ctx) => {
    await ctx.answerCallbackQuery();
    await deps.ephemeral.clear(ctx.chat!.id); // remove the /running cards; 🔀 Switched stays
    await switchAndShow(ctx, deps, ctx.match![1]!);
  });

  bot.callbackQuery(new RegExp(`^run:close:${UUID}$`), async (ctx) => {
    const id = ctx.match![1]!;
    await deps.registry.controller(ctx.chat!.id).close(id);
    await ctx.answerCallbackQuery({ text: "Закрыта" });
    await showRunning(ctx, deps);
  });
}

async function deliverSwitch(ctx: Context, deps: BotDeps, res: SwitchResult): Promise<void> {
  const proj = res.projectName ?? "session";
  const sid = res.sessionId ? res.sessionId.slice(0, 8) : "?";
  if (res.alreadyForeground) {
    await ctx.reply(`Уже открыта сессия ${proj} (${sid}).`);
    return;
  }
  const working = res.busy ? " \u00B7 \u23F3 продолжает работу" : "";
  await refreshMenu(ctx, deps, `\u{1F500} Открыта сессия ${proj} (${sid})${working}`);

  if (res.unread.length === 0) {
    if (!res.busy) await ctx.reply(res.firstView ? "Предыдущих сообщений нет." : "\u2705 Новых сообщений нет.");
    return;
  }
  const header = res.firstView
    ? `\u{1F4DC} **Последние сообщения** \u2014 ${proj}`
    : `\u{1F4EC} **${res.unread.length} новых сообщений** \u2014 ${proj}`;
  const body = res.unread.map(fmtEntry).join("\n\n");
  await sendMarkdownDoc(deps.api, ctx.chat!.id, `${header}\n\n${body}\n\n${res.rt.tags}`);

  // Replay how the session's last turn ended (Done + file summary) — this isn't
  // in the .jsonl, so it's the footer you'd have seen had you been watching.
  if (!res.busy && res.rt.lastTurnSummary) {
    await ctx.reply(res.rt.lastTurnSummary);
  }
}

function fmtEntry(e: HistoryEntry): string {
  const icon = ROLE_ICON[e.role] ?? "\u2022";
  if (e.role === "tool") return `${icon} ${e.tool ? `\`${e.tool}\`` : "tool"}`;
  const text = e.text.length > ENTRY_MAX ? e.text.slice(0, ENTRY_MAX) + " \u2026" : e.text;
  return `${icon} ${text}`;
}
