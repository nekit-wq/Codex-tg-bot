/**
 * Menu surfaces:
 *  - a tiny PERSISTENT bar (☰ Menu · 📁 Создать папку · ⏹ Stop) — minimal footprint;
 *  - a full, organized INLINE menu opened on demand (and hideable).
 * Live state (project/agent/model/reasoning/context) lives in the pinned panel,
 * so the bar stays clean.
 */
import { InlineKeyboard, Keyboard } from "grammy";

export const MENU_BTN = "\u2630 Меню"; // ☰
export const FOLDER_BTN = "📁 Создать папку";
export const RUNNING_BTN = "\u{1F9ED} Активные";
export const STOP_BTN = "\u23F9 Стоп";
export const LEGACY_MENU_BTN = "☰ Menu";
export const LEGACY_RUNNING_BTN = "🧭 Running";
export const LEGACY_STOP_BTN = "⏹ Stop";
export const BAR_LABELS = [
  MENU_BTN, FOLDER_BTN, RUNNING_BTN, STOP_BTN, LEGACY_MENU_BTN, LEGACY_RUNNING_BTN, LEGACY_STOP_BTN,
];

/** The always-visible compact bar. */
export function compactKeyboard(): Keyboard {
  return new Keyboard().text(MENU_BTN).text(FOLDER_BTN).text(STOP_BTN).resized().persistent();
}

/** The full, grouped inline menu (opened via ☰ Menu or /menu). */
export function mainMenuInline(state: { agent: string; model: string; reasoning: string }): InlineKeyboard {
  const t = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1) + "\u2026" : s);
  return new InlineKeyboard()
    .text("\u{1F4C1} Проект", "m:project")
    .text("\u{1F195} Новая сессия", "m:new")
    .row()
    .text("\u{1F9ED} Активные", "m:running")
    .text("\u{1F5C2} Сессии", "m:sessions")
    .row()
    .text(`\u{1F916} Агент \u00B7 ${t(state.agent, 24)}`, "m:agent")
    .row()
    .text(`\u{1F9E9} Модель \u00B7 ${t(state.model, 24)}`, "m:model")
    .row()
    .text(`\u{1F9E0} Глубина анализа \u00B7 ${t(state.reasoning, 24)}`, "m:reasoning")
    .row()
    .text("🛡 Песочница", "sandbox").row()
    .text("\u2705 Задачи", "m:tasks")
    .text("\u{1F4CA} Состояние", "m:status")
    .text("\u{1F4B3} Лимиты", "m:usage")
    .row()
    .text("\u{1F465} Аккаунты", "m:accounts")
    .row()
    .text("\u{1F9E9} MCP", "m:mcp")
    .text("\u23F9 Стоп", "m:stop")
    .text("\u{1F6D1} Завершить все", "m:killall")
    .row()
    .text("\u2328\uFE0F Показать клавиатуру", "m:showbar")
    .text("\u{1F648} Скрыть клавиатуру", "m:hidebar")
    .text("\u2716 Закрыть", "m:close");
}
