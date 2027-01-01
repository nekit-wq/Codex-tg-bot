import { InlineKeyboard, type Bot, type Context } from "grammy";
import type { BotDeps } from "../deps.js";

async function panel(ctx: Context, deps: BotDeps, action?: string) {
  const id = ctx.chat!.id;
  if (ctx.chat?.type !== "private" || !deps.cfg.allowedUsers.has(String(ctx.from?.id))) {
    return void await ctx.reply("Настройки доступны в личном чате пользователям из ALLOWED_USERS.");
  }
  if (action) deps.settings.update(id, { sandbox: action === "on" });
  const strict = deps.settings.get(id).sandbox === true;
  const mode = strict ? "Включена · запись в проекте, без сети и повышения прав."
    : deps.cfg.trustAllTools ? "Выключена · полный доступ к системе."
    : "По настройкам сервера · запись в проекте, возможны запросы разрешений.";
  const kb = new InlineKeyboard();
  if (!strict) kb.text("🛡 Включить песочницу", "sandbox:on");
  else kb.text(deps.cfg.trustAllTools ? "Вернуть полный доступ" : "Вернуть настройки сервера", "sandbox:off");
  await deps.ephemeral.open(ctx);
  await deps.ephemeral.reply(ctx, `🛡 Песочница Codex\n${mode}\n\nДействует со следующего запроса во всех сессиях и задачах этого чата. Проводник бота работает отдельно.`, { reply_markup: kb });
}

export function registerSandbox(bot: Bot, deps: BotDeps) {
  bot.command("sandbox", ctx => panel(ctx, deps));
  bot.callbackQuery(/^sandbox(?::(on|off))?$/, async ctx => {
    await ctx.answerCallbackQuery();
    await panel(ctx, deps, ctx.match[1]);
  });
}
