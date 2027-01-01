/**
 * Menu handler — maps the persistent reply-keyboard buttons (matched by emoji
 * prefix for stateful ones) to actions, and provides inline submenus for Agent
 * (live Codex collaboration presets), Reasoning,
 * and Model. Changing a value re-renders the keyboard so its labels always
 * reflect the current state.
 */
import { type Bot, type Context, InlineKeyboard } from "grammy";
import { reasoningLabel } from "../../app/reasoning.js";
import { REASONING_LEVELS, type ReasoningEffort } from "../../app/types.js";
import type { BotDeps } from "../deps.js";
import { askFolder } from "./folders.js";
import { FOLDER_BTN, BAR_LABELS, compactKeyboard, mainMenuInline, LEGACY_MENU_BTN, LEGACY_RUNNING_BTN, LEGACY_STOP_BTN, MENU_BTN, RUNNING_BTN, STOP_BTN } from "../menu/keyboard.js";
import { refreshMenu } from "../menu/refresh.js";
import { showKillConfirm } from "./kill.js";
import { showMcp } from "./mcp.js";
import { showProjects } from "./projects.js";
import { showRunning } from "./running.js";
import { showAccounts } from "./accounts.js";
import { showSessions } from "./sessions.js";
import { showTasks } from "./tasks.js";
import { showUsage } from "./usage.js";

/** Open the full inline menu, showing the current agent/model/reasoning. */
export async function openMainMenu(ctx: Context, deps: BotDeps): Promise<void> {
  await deps.ephemeral.open(ctx);
  const rt = deps.registry.get(ctx.chat!.id);
  await deps.ephemeral.reply(ctx, "\u2699\uFE0F Меню", {
    reply_markup: mainMenuInline({
      agent: rt.agent || "по умолчанию",
      model: rt.model || "по умолчанию",
      reasoning: reasoningLabel(rt.reasoning),
    }),
  });
}

export function registerMenu(bot: Bot, deps: BotDeps): void {
  // Compact persistent bar.
  bot.hears(BAR_LABELS, async (ctx) => {
    deps.wizard.abort(ctx.chat.id);
    switch (ctx.message?.text) {
      case MENU_BTN:
      case LEGACY_MENU_BTN:
        return openMainMenu(ctx, deps);
      case FOLDER_BTN:
        return askFolder(ctx, deps, deps.registry.get(ctx.chat.id).cwd);
      case RUNNING_BTN:
      case LEGACY_RUNNING_BTN:
        return showRunning(ctx, deps);
      case STOP_BTN:
      case LEGACY_STOP_BTN: {
        const rt = deps.registry.get(ctx.chat.id);
        return void ctx.reply((await rt.cancel()) ? "\u23F9 Останавливаю\u2026" : "Активных запросов нет.");
      }
    }
  });

  // Inline menu actions.
  bot.callbackQuery(/^m:(\w+)$/, (ctx) => dispatchMenu(ctx, deps, ctx.match![1]!));

  // ── Agent (live collaboration presets from Codex) ───────────────────────
  bot.callbackQuery(/^agent:set:(\d+)$/, async (ctx) => {
    const mode = deps.acp.availableModes[Number(ctx.match![1])];
    if (!mode) return void ctx.answerCallbackQuery({ text: "Список устарел. Откройте список агентов снова." });
    await deps.registry.get(ctx.chat!.id).setAgentPref(mode.id);
    await confirm(ctx, deps, `\u{1F916} Агент: ${mode.name}`);
  });

  // ── Reasoning ──────────────────────────────────────────────────────────────
  bot.callbackQuery(/^reason:(minimal|low|medium|high|max)$/, async (ctx) => {
    const level = ctx.match![1] as ReasoningEffort;
    deps.registry.get(ctx.chat!.id).setReasoningPref(level);
    await confirm(ctx, deps, `\u{1F9E0} Глубина анализа: ${reasoningLabel(level)}`);
  });

  // ── Model ────────────────────────────────────────────────────────────────
  bot.callbackQuery(/^model:set:(\d+)$/, async (ctx) => {
    const entry = deps.acp.availableModels[Number(ctx.match![1])];
    if (!entry) return void ctx.answerCallbackQuery({ text: "Список устарел. Откройте список моделей снова." });
    const res = await deps.registry.get(ctx.chat!.id).setModelPref(entry.modelId);
    await confirm(ctx, deps, res.ok ? `\u{1F9E9} Модель: ${entry.name}` : `\u26A0\uFE0F Не удалось выбрать модель: ${res.error}`);
  });
  bot.callbackQuery("model:clear", async (ctx) => {
    await deps.registry.get(ctx.chat!.id).setModelPref("");
    await confirm(ctx, deps, "\u{1F9E9} Модель: по умолчанию");
  });
}

/** Dispatch an inline-menu action (`m:<action>`). */
async function dispatchMenu(ctx: Context, deps: BotDeps, action: string): Promise<void> {
  const chatId = ctx.chat!.id;
  const rt = deps.registry.get(chatId);
  switch (action) {
    case "close":
      await ctx.answerCallbackQuery();
      return void ctx.deleteMessage().catch(() => {});
    case "hidebar":
      await ctx.answerCallbackQuery();
      await ctx.deleteMessage().catch(() => {});
      return void ctx.reply("\u{1F648} Клавиатура скрыта. Чтобы вернуть её, отправьте /menu.", {
        reply_markup: { remove_keyboard: true },
      });
    case "showbar":
      await ctx.answerCallbackQuery();
      return void ctx.reply("\u2328\uFE0F Клавиатура снова видна.", { reply_markup: compactKeyboard() });
    case "project":
      await ctx.answerCallbackQuery();
      return showProjects(ctx, deps);
    case "running":
      await ctx.answerCallbackQuery();
      return showRunning(ctx, deps);
    case "sessions":
      await ctx.answerCallbackQuery();
      return showSessions(ctx, deps);
    case "tasks":
      await ctx.answerCallbackQuery();
      return showTasks(ctx, deps);
    case "agent":
      await ctx.answerCallbackQuery();
      return showAgentMenu(ctx, deps);
    case "model":
      await ctx.answerCallbackQuery();
      return showModelMenu(ctx, deps);
    case "reasoning":
      await ctx.answerCallbackQuery();
      return showReasoningMenu(ctx, deps);
    case "status":
      await ctx.answerCallbackQuery();
      await deps.statusPanel.refresh(chatId);
      await deps.ephemeral.open(ctx);
      return void deps.ephemeral.reply(ctx, deps.statusPanel.render(chatId));
    case "usage":
      await ctx.answerCallbackQuery();
      return showUsage(ctx, deps);
    case "accounts":
      await ctx.answerCallbackQuery();
      return showAccounts(ctx, deps);
    case "mcp":
      await ctx.answerCallbackQuery();
      return showMcp(ctx, deps);
    case "killall":
      await ctx.answerCallbackQuery();
      return showKillConfirm(ctx, deps);
    case "new":
      await ctx.answerCallbackQuery();
      try {
        await deps.registry.controller(chatId).addNew(rt.cwd, rt.projectName);
        return refreshMenu(ctx, deps, `\u2728 New session in ${rt.projectName ?? rt.cwd}`);
      } catch (e) {
        return void ctx.reply(`\u274C ${(e as Error).message}`);
      }
    case "stop":
      return void ctx.answerCallbackQuery({ text: (await rt.cancel()) ? "Останавливаю\u2026" : "Активных запросов нет" });
    default:
      return void ctx.answerCallbackQuery();
  }
}

async function confirm(ctx: Context, deps: BotDeps, text: string): Promise<void> {
  await ctx.answerCallbackQuery({ text });
  try {
    await ctx.deleteMessage();
  } catch {
    /* ignore */
  }
  await deps.statusPanel.refresh(ctx.chat!.id);
  await openMainMenu(ctx, deps); // reopen so the new value is visible
}

async function showAgentMenu(ctx: Context, deps: BotDeps): Promise<void> {
  const rt = deps.registry.get(ctx.chat!.id);
  await ensureReady(ctx, rt);
  await deps.ephemeral.open(ctx);
  const modes = deps.acp.availableModes.slice(0, 60);
  if (modes.length === 0) {
    await deps.ephemeral.reply(ctx, `Текущий агент: ${rt.agent || "по умолчанию"}\nВ этой версии Codex нет доступных режимов.`);
    return;
  }
  const kb = new InlineKeyboard();
  modes.forEach((m, i) => kb.text(`${m.id === rt.agent ? "\u2713 " : ""}${m.name}`, `agent:set:${i}`).row());
  await deps.ephemeral.reply(ctx, `Текущий агент: ${rt.agent || "по умолчанию"}\nВыберите агента:`, { reply_markup: kb });
}

async function showReasoningMenu(ctx: Context, deps: BotDeps): Promise<void> {
  const rt = deps.registry.get(ctx.chat!.id);
  await deps.ephemeral.open(ctx);
  const kb = new InlineKeyboard();
  REASONING_LEVELS.forEach((l) => kb.text(`${l === rt.reasoning ? "\u2713 " : ""}${reasoningLabel(l)}`, `reason:${l}`));
  await deps.ephemeral.reply(ctx, `Текущая глубина анализа: ${reasoningLabel(rt.reasoning)}\nВыберите уровень:`, { reply_markup: kb });
}

async function showModelMenu(ctx: Context, deps: BotDeps): Promise<void> {
  const rt = deps.registry.get(ctx.chat!.id);
  await ensureReady(ctx, rt);
  await deps.ephemeral.open(ctx);
  const models = deps.acp.availableModels;
  if (models.length === 0) {
    await deps.ephemeral.reply(ctx, "Список моделей пока недоступен. Отправьте сообщение и повторите попытку.");
    return;
  }
  const current = rt.model || deps.acp.currentModelId;
  const kb = new InlineKeyboard();
  models.forEach((m, i) => kb.text(`${m.modelId === current ? "\u2713 " : ""}${m.name}`, `model:set:${i}`).row());
  kb.text("Модель агента по умолчанию", "model:clear");
  await deps.ephemeral.reply(ctx, `Текущая модель: ${rt.model || "по умолчанию"}\nВыберите модель:`, { reply_markup: kb });
}

/** Ensure a session is live so models/modes are populated; show typing meanwhile. */
async function ensureReady(ctx: Context, rt: { prepare: () => Promise<void> }): Promise<void> {
  try {
    await ctx.replyWithChatAction("typing");
  } catch {
    /* ignore */
  }
  try {
    await rt.prepare();
  } catch {
    /* menu will show whatever is available */
  }
}
