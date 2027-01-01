/**
 * System commands: /queue /clearqueue /model /restart.
 */
import type { Bot } from "grammy";
import type { BotDeps } from "../deps.js";

export function registerSystem(bot: Bot, deps: BotDeps): void {
  bot.command("queue", async (ctx) => {
    const rt = deps.registry.get(ctx.chat.id);
    if (rt.queueLength === 0) {
      await ctx.reply("Очередь пуста. Отправьте сообщение во время работы Codex или используйте /btw <текст>.");
      return;
    }
    await ctx.reply(`\u{1F4E5} Запросов в очереди: ${rt.queueLength}. Они запустятся после текущего. Для запуска очереди используйте /flush.`);
  });

  bot.command("clearqueue", async (ctx) => {
    const rt = deps.registry.get(ctx.chat.id);
    const n = rt.clearQueue();
    await ctx.reply(n > 0 ? `\u{1F5D1} Удалено запросов из очереди: ${n}.` : "Очередь уже пуста.");
  });

  bot.command("model", async (ctx) => {
    const modelId = (ctx.match || "").toString().trim();
    const rt = deps.registry.get(ctx.chat.id);
    if (!modelId) {
      await ctx.reply("Чтобы выбрать модель для текущей сессии, введите /model <id модели>.");
      return;
    }
    if (!rt.sessionId) {
      await ctx.reply("Активной сессии пока нет. Отправьте сообщение или выберите папку через /projects.");
      return;
    }
    try {
      await deps.acp.setModel(rt.sessionId, modelId);
      await ctx.reply(`\u2705 Модель этой сессии: \`${modelId}\`.`, { parse_mode: "Markdown" });
    } catch (err) {
      await ctx.reply(`\u274C Не удалось выбрать модель: ${(err as Error).message}`);
    }
  });

  bot.command("restart", async (ctx) => {
    await ctx.reply("\u{1F501} Перезапускаю Codex\u2026");
    try {
      await deps.acp.restart();
      await ctx.reply("\u2705 Codex перезапущен. Сессия восстановится после следующего сообщения.");
    } catch (err) {
      await ctx.reply(`\u274C Не удалось перезапустить Codex: ${(err as Error).message}`);
    }
  });
}
