import { type Bot, type Context } from "grammy";
import { basename } from "node:path";
import type { BotDeps } from "../deps.js";
import { sessionList } from "./session-list.js";
import { latestTopic, readHistory } from "../../sessions/history.js";
import type { SessionMeta } from "../../sessions/types.js";
import { refreshMenu } from "../menu/refresh.js";
import { showHistory } from "./history.js";
import { buildSessionCard } from "./session-card.js";

/** How many session cards per page. */
const PAGE_SIZE = 10;
const UUID = "([0-9a-fA-F-]{36})";

export async function showSessions(ctx: Context, deps: BotDeps, query?: string): Promise<void> {
  const q = (query ?? "").trim().toLowerCase();
  let metas = deps.store.list(q ? 400 : 200);
  if (q) {
    metas = metas.filter((m) => `${m.title} ${m.cwd} ${m.sessionId}`.toLowerCase().includes(q));
  }
  if (metas.length === 0) {
    await deps.ephemeral.open(ctx);
    await deps.ephemeral.reply(ctx, q ? `Нет сессий по запросу "${q}".` : "Сохранённых сессий нет.");
    return;
  }
  deps.menuCache.setSessions(ctx.chat!.id, metas, q ? `Сессии по запросу "${q}"` : "Недавние сессии");
  await renderSessionPage(ctx, deps, 0);
}

/** Show a page in one message. */
async function renderSessionPage(ctx: Context, deps: BotDeps, page: number): Promise<void> {
  await deps.ephemeral.open(ctx);
  const cached = deps.menuCache.getSessions(ctx.chat!.id);
  if (!cached) return;
  const { metas, heading } = cached;
  const totalPages = Math.max(1, Math.ceil(metas.length / PAGE_SIZE));
  const p = Math.min(Math.max(0, page), totalPages - 1);
  const slice = metas.slice(p * PAGE_SIZE, p * PAGE_SIZE + PAGE_SIZE);

  const controlled = deps.registry.controller(ctx.chat!.id).list();
  const { text, keyboard } = sessionList(`${heading} · ${metas.length}`, slice.map(m => ({
    project: basename(m.cwd) || m.cwd || "Без проекта",
    topic: latestTopic(deps.store.jsonlPath(m.sessionId)) || m.title,
    updated: m.updatedAt,
    running: controlled.find(r => r.sessionId === m.sessionId),
    active: m.active,
    callback: `detail:${m.sessionId}`,
  })));
  if (totalPages > 1) {
    keyboard.row();
    if (p > 0) keyboard.text("← Назад", `sp:${p - 1}`);
    keyboard.text(`${p + 1}/${totalPages}`, "noop");
    if (p < totalPages - 1) keyboard.text("Далее →", `sp:${p + 1}`);
  }
  await deps.ephemeral.reply(ctx, text, { reply_markup: keyboard });
}

export function registerSessions(bot: Bot, deps: BotDeps): void {
  bot.callbackQuery(new RegExp(`^detail:${UUID}$`), async (ctx) => {
    const id = ctx.match[1]!;
    const m = deps.store.get(id);
    if (!m) return void await ctx.answerCallbackQuery({ text: "Сессия не найдена" });
    await ctx.answerCallbackQuery();
    const running = deps.registry.controller(ctx.chat!.id).list().find(r => r.sessionId === id);
    const { text, keyboard } = buildSessionCard(m, {
      contextPct: deps.acp.metadataFor(id)?.contextUsagePercentage,
      selfPid: deps.acp.pid, progress: running?.progress,
    });
    if (running) keyboard.inline_keyboard[0]![0] = {
      text: running.foreground ? "📍 Текущая" : "Переключиться",
      callback_data: running.foreground ? "run:noop" : `run:switch:${id}`,
    };
    await deps.ephemeral.reply(ctx, text, { reply_markup: keyboard });
  });

  bot.command("sessions", (ctx) => showSessions(ctx, deps, ctx.match?.toString()));

  bot.command("active", async (ctx) => {
    const metas = deps.store.listActive();
    if (metas.length === 0) {
      await deps.ephemeral.open(ctx);
      await deps.ephemeral.reply(ctx, "На компьютере нет активных сессий.");
      return;
    }
    deps.menuCache.setSessions(ctx.chat!.id, metas, "Активные сессии");
    await renderSessionPage(ctx, deps, 0);
  });

  bot.callbackQuery(/^sp:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    await renderSessionPage(ctx, deps, Number(ctx.match![1]));
  });

  bot.command("unwatch", async (ctx) => {
    const rt = deps.registry.get(ctx.chat.id);
    await ctx.reply(rt.stopWatch() ? "\u{1F6D1} Наблюдение остановлено." : "Нет сессий под наблюдением.");
  });

  bot.callbackQuery(new RegExp(`^sess:${UUID}$`), async (ctx) => {
    const id = ctx.match![1]!;
    const meta = deps.store.get(id);
    if (!meta) {
      await ctx.answerCallbackQuery({ text: "Session not found." });
      return;
    }
    await ctx.answerCallbackQuery();
    await deps.ephemeral.clear(ctx.chat!.id); // remove the session cards
    const fgCwd = deps.registry.get(ctx.chat!.id).cwd;
    const cwd = meta.cwd || fgCwd;
    const projectName = basename(meta.cwd || fgCwd) || "session";
    const prior = readHistory(deps.store.jsonlPath(id), 24);
    try {
      const { result, alreadyControlled } = await deps.registry
        .controller(ctx.chat!.id)
        .addAttach(id, cwd, projectName, prior);
      await ctx.reply(alreadyControlled ? `\u{1F500} Переключено на ${meta.title}` : connectMessage(result, meta));
      await refreshMenu(ctx, deps, `\u{1F4C2} ${meta.title}`);
      await showHistory(deps, ctx.chat!.id, id, meta);
    } catch (err) {
      await ctx.reply(`\u274C Не удалось подключиться: ${(err as Error).message}`);
    }
  });

  bot.callbackQuery(new RegExp(`^hist:${UUID}$`), async (ctx) => {
    const id = ctx.match![1]!;
    await ctx.answerCallbackQuery();
    const meta = deps.store.get(id);
    await showHistory(deps, ctx.chat!.id, id, meta);
  });

  bot.callbackQuery(new RegExp(`^watch:${UUID}$`), async (ctx) => {
    const id = ctx.match![1]!;
    await ctx.answerCallbackQuery();
    const meta = deps.store.get(id);
    const rt = deps.registry.get(ctx.chat!.id);
    rt.startWatch(deps.store.jsonlPath(id));
    await ctx.reply(
      `\u{1F4E1} Watching live: ${meta?.title ?? id.slice(0, 8)}\nNew activity streams here. Send /unwatch to stop.`,
    );
  });
}

function connectMessage(result: "resumed" | "forked", meta: SessionMeta): string {
  if (result === "resumed") {
    return `\u2705 Resumed: ${meta.title}\n${meta.cwd}\n\nSend a message to continue.`;
  }
  return [
    `\u26A0\uFE0F ${meta.title} is live on your PC right now, so Codex keeps it locked.`,
    `I opened a linked continuation here in the same project with its recent context.`,
    `${meta.cwd}`,
    ``,
    `Send a message to keep going \u2014 or tap \u{1F4E1} to watch the original live.`,
  ].join("\n");
}
