/**
 * Control commands: /start /help /status /new /cancel /btw /flush.
 */
import type { Bot } from "grammy";
import { basename } from "node:path";
import { textPrompt } from "../../app/types.js";
import type { BotDeps } from "../deps.js";
import { HELP_TEXT } from "../commands.js";
import { compactKeyboard } from "../menu/keyboard.js";
import { refreshMenu } from "../menu/refresh.js";
import { extractReplyContext } from "../reply-context.js";
import { openMainMenu } from "./menu.js";

export function registerControl(bot: Bot, deps: BotDeps): void {
  bot.command("start", async (ctx) => {
    const rt = deps.registry.get(ctx.chat.id);
    const agent = deps.acp.agentInfo;
    const lines = [
      "\u{1F44B} Привет! Здесь можно работать с Codex через Telegram.",
      agent?.name ? `Подключено к ${agent.name} ${agent.version ?? ""}`.trim() : "",
      "",
      "Нажмите «☰ Меню», чтобы открыть команды.",
      "Чтобы начать работу, отправьте сообщение. Текущее состояние можно посмотреть командой /status.",
    ].filter(Boolean);
    await ctx.reply(lines.join("\n"), { reply_markup: compactKeyboard() });
    await deps.statusPanel.refresh(ctx.chat.id);
  });

  bot.command("menu", async (ctx) => {
    await openMainMenu(ctx, deps);
    await deps.statusPanel.refresh(ctx.chat.id);
  });

  bot.command("help", async (ctx) => {
    await ctx.reply(HELP_TEXT);
  });

  bot.command("status", async (ctx) => {
    const rt = deps.registry.get(ctx.chat.id);
    const lines = [
      "\u{1F4CA} Состояние",
      `Проект: ${rt.projectName ?? (basename(rt.cwd) || rt.cwd)}`,
      `Папка: ${rt.cwd}`,
      `Сессия: ${rt.sessionId ?? "ещё нет"}`,
      `Состояние: ${rt.isBusy ? "\u23F3 работает" : "\u2705 ожидание"}`,
      `Запросов в очереди: ${rt.queueLength}`,
    ];
    const subagents = deps.registry.subagentSummaryForChat(ctx.chat.id);
    if (subagents) lines.push(`Субагенты: ${subagents}`);
    await ctx.reply(lines.join("\n"));
  });

  bot.command("new", async (ctx) => {
    const rt = deps.registry.get(ctx.chat.id);
    try {
      await deps.registry.controller(ctx.chat.id).addNew(rt.cwd, rt.projectName);
      await refreshMenu(ctx, deps, `\u2728 Новая сессия в проекте ${rt.projectName ?? rt.cwd}`);
    } catch (err) {
      await ctx.reply(`\u274C Не удалось создать сессию: ${(err as Error).message}`);
    }
  });

  bot.command("cancel", async (ctx) => {
    const rt = deps.registry.get(ctx.chat.id);
    const cancelled = await rt.cancel();
    await ctx.reply(cancelled ? "\u23F9 Останавливаю текущий запрос\u2026" : "Активных запросов нет.");
  });

  bot.command("btw", async (ctx) => {
    const text = (ctx.match || "").toString().trim();
    if (!text) {
      await ctx.reply("Введите /btw <запрос>, чтобы выполнить его сейчас или следующим.");
      return;
    }
    const rt = deps.registry.get(ctx.chat.id);
    // Run it right away when idle; otherwise queue it to run automatically the
    // moment the current turn finishes (can't interrupt an in-flight agent turn).
    const outcome = await rt.submit(textPrompt(text, undefined, extractReplyContext(ctx)));
    if (outcome === "queued") {
      await ctx.reply(
        `\u{1F4E5} Запрос в очереди под номером ${rt.queueLength}. Он запустится после текущего.`,
      );
    } else {
      await ctx.reply("\u25B6\uFE0F Начинаю\u2026");
    }
  });

  bot.command("flush", async (ctx) => {
    const rt = deps.registry.get(ctx.chat.id);
    if (rt.queueLength === 0) {
      await ctx.reply("Очередь пуста.");
      return;
    }
    if (rt.isBusy) {
      await ctx.reply(`\u23F3 Запросов в очереди: ${rt.queueLength}. Они запустятся после текущего.`);
      return;
    }
    // Idle: drain the queue by submitting an empty trigger that flushes.
    await ctx.reply("\u25B6\uFE0F Запускаю запросы из очереди\u2026");
    const drained = rt.drainQueueToPrompt();
    if (drained) await rt.submit(drained);
  });
}
