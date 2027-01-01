import { InlineKeyboard } from "grammy";
import type { RunningSession } from "../chat-controller.js";
import { relTime } from "./session-card.js";

interface Row {
  project: string;
  topic: string;
  updated?: string;
  running?: RunningSession;
  active?: boolean;
  callback: string;
}

function short(value: string, limit: number): string {
  const chars = Array.from(value.replace(/\s+/g, " ").trim());
  return chars.length <= limit ? chars.join("") : chars.slice(0, limit - 1).join("") + "…";
}

export function sessionList(heading: string, rows: Row[]) {
  const keyboard = new InlineKeyboard();
  const lines = [short(heading, 100)];
  rows.forEach(({ project, topic, updated, running, active, callback }, i) => {
    const state = running ? (running.busy ? "⏳ работает" : "ожидает") : active ? "открыта на ПК" : "сохранена";
    const info = [state];
    if (running?.busy && running.progress !== undefined) info.push(`${running.progress}%`);
    if (running?.unread) info.push(`📩 ${running.unread}`);
    if (updated) info.push(relTime(updated));
    lines.push(`\n${i + 1}. ${running?.foreground ? "📍 Здесь · " : ""}${short(project, 32)}`,
      short(topic, 86) || "Пока нет сообщений", info.join(" · "));
    keyboard.text(String(i + 1), callback);
    if (i + 1 < rows.length && (i + 1) % 5 === 0) keyboard.row();
  });
  lines.push("\nНажмите номер для подробностей.");
  return { text: lines.join("\n"), keyboard };
}
