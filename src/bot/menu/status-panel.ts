/**
 * Status panel — a pinned message that always shows the current project,
 * agent, reasoning effort, model, session and activity. Updated whenever the
 * runtime's state changes. The pinned message id is persisted per chat.
 */
import { type Api, GrammyError } from "grammy";
import { basename } from "node:path";
import { reasoningLabel } from "../../app/reasoning.js";
import type { SettingsStore } from "../../app/settings-store.js";
import { createLogger } from "../../logger.js";
import type { RuntimeRegistry } from "../registry.js";

const log = createLogger("status-panel");

/** Minimum gap between pinned-panel edits per chat (coalesces bursty updates). */
const REFRESH_THROTTLE_MS = 1000;

export class StatusPanel {
  /** Per-chat coalescing + serialization: only ONE refresh runs at a time per
   *  chat, so concurrent state changes (e.g. many subagents updating at once)
   *  can't each create a duplicate pinned panel. `again` collapses a burst into
   *  a single follow-up run; `lastRun` throttles edits. */
  private readonly busy = new Map<number, boolean>();
  private readonly again = new Map<number, boolean>();
  private readonly lastRun = new Map<number, number>();

  constructor(
    private readonly api: Api,
    private readonly settings: SettingsStore,
    private readonly registry: RuntimeRegistry,
  ) {}

  /** Build the status text from settings + live runtime state. */
  render(chatId: number): string {
    const rt = this.registry.get(chatId);
    // Project comes from the live foreground runtime — not the persisted single
    // session — so it always matches the session id shown below, even right
    // after switching between controlled sessions in different projects.
    const project = rt.projectName || (rt.cwd ? basename(rt.cwd) : "нет проекта");
    const session = rt.sessionId ? rt.sessionId.slice(0, 8) : "нет сессии";
    const meta = rt.contextInfo();
    const ctxPct = meta?.contextUsagePercentage;
    const running = this.registry.controller(chatId).count();
    const subagents = this.registry.subagentSummaryForChat(chatId);

    const SEP = " | "; // pipe delimiter between inline fields
    const lines: string[] = [];

    const activity: string[] = [rt.isBusy ? "\u23F3 Выполняется" : "\u2705 Ожидание"];
    if (rt.queueLength > 0) activity.push(`\u{1F4E5} В очереди: ${rt.queueLength}`);
    if (running > 1) activity.push(`\u{1F9ED} Сессий: ${running}`);
    if (rt.isWatching) activity.push("\u{1F4E1} Наблюдение");
    if (subagents) activity.push(`\u{1F465} ${subagents}`);
    lines.push(activity.join(SEP));

    lines.push(`💬 Завершено запросов: ${rt.turns}`);
    lines.push(`📁 Проект: ${project}`, `🧵 Сессия: ${session}`);
    lines.push(`🤖 Модель: ${rt.model || "Авто"} · ${reasoningLabel(rt.reasoning)}`);
    lines.push(`🛠 Режим: ${rt.agent || "Авто"}`);
    if (ctxPct !== undefined) lines.push(`📊 Контекст: ${ctxPct.toFixed(0)}%`);

    return lines.join("\n");
  }

  /** Coalesced, serialized refresh: only ONE update runs per chat at a time, so
   *  rapid state changes (many subagents, fast tool calls) can't each create a
   *  duplicate pinned panel. Extra requests during a run collapse into a single
   *  follow-up run, throttled so we don't hammer Telegram with edits. */
  async refresh(chatId: number): Promise<void> {
    if (this.busy.get(chatId)) {
      this.again.set(chatId, true);
      return;
    }
    this.busy.set(chatId, true);
    try {
      do {
        this.again.set(chatId, false);
        const since = Date.now() - (this.lastRun.get(chatId) ?? 0);
        if (since < REFRESH_THROTTLE_MS) await sleep(REFRESH_THROTTLE_MS - since);
        await this.doRefresh(chatId);
        this.lastRun.set(chatId, Date.now());
      } while (this.again.get(chatId));
    } finally {
      this.busy.set(chatId, false);
    }
  }

  /** One render + send/edit pass. Never spawns a duplicate panel: it only
   *  (re)creates when there's no panel yet, or the existing one is truly gone. */
  private async doRefresh(chatId: number): Promise<void> {
    const id = this.settings.get(chatId).statusMessageId;
    const text = this.render(chatId);
    if (id) {
      try {
        await this.api.editMessageText(chatId, id, text, { reply_markup: { inline_keyboard: [] } });
        return;
      } catch (err) {
        if (isNotModified(err)) return;
        // Only recreate when the panel is genuinely gone — a transient failure
        // (429 / network) must NOT spawn a duplicate; skip and retry next time.
        if (!isMessageGone(err)) {
          log.debug("status edit failed (transient), keeping panel:", (err as Error).message);
          return;
        }
        log.debug("status panel gone, recreating:", (err as Error).message);
      }
    }
    await this.create(chatId, text);
  }

  private async create(chatId: number, text: string): Promise<void> {
    try {
      const msg = await this.api.sendMessage(chatId, text, { disable_notification: true });
      this.settings.update(chatId, { statusMessageId: msg.message_id });
      await this.api.pinChatMessage(chatId, msg.message_id, { disable_notification: true });
    } catch (err) {
      log.debug("status create/pin failed:", (err as Error).message);
    }
  }
}

function isNotModified(err: unknown): boolean {
  return err instanceof GrammyError && /not modified/i.test(err.description);
}

/** True only when the panel message is genuinely gone (so recreating is the
 *  right move) — never for transient errors like 429 or network blips. */
function isMessageGone(err: unknown): boolean {
  return (
    err instanceof GrammyError &&
    /message to edit not found|message can't be edited|message_id_invalid|message to be edited/i.test(err.description)
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
