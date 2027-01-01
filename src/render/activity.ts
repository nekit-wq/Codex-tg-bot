import type { SessionUpdate } from "../acp/types.js";

// Show only an executable and a known subcommand. Never echo arbitrary arguments.
function commandName(command: string): string {
  const match = command.trim().replace(/^(?:\/[^\s]+\/)?(?:ba|z)?sh\s+-[il]*c\s+['"]?/, "")
    .match(/^(?:[\w./-]+\/)?([\w.-]+)(?:\s+([\w-]+))?/);
  if (!match) return "";
  const [, bin, action] = match;
  const known = /^(npm|pnpm|yarn|git|cargo|go|docker|uv)$/;
  const verbs = /^(run|test|build|install|check|status|diff|log|show|add|commit|version|pull|push|fetch|start|compose)$/;
  return known.test(bin!) && verbs.test(action ?? "") ? `${bin} ${action}` : bin!.slice(0, 40);
}

export function activityLabel(update: SessionUpdate): string {
  if (update.kind === "execute") {
    const name = commandName(update.title ?? "");
    const label = update.status === "failed" ? "❌ Ошибка команды" : "💻 Команда";
    return name ? `${label} · ${name}` : label;
  }
  if (update.status === "failed") return "Ошибка инструмента";
  switch (update.kind) {
    case "edit": return "Изменение файла";
    case "read": return "Чтение файла";
    case "search": return "Поиск";
    case "fetch": return "Загрузка данных";
    case "delete": return "Удаление файла";
    case "move": return "Перемещение файла";
    default: return "Вызов инструмента";
  }
}
