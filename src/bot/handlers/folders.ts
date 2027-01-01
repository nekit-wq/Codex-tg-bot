import { randomBytes } from "node:crypto";
import { mkdir, readdir, realpath } from "node:fs/promises";
import { basename, dirname, join, parse } from "node:path";
import { InlineKeyboard, type Bot, type Context } from "grammy";
import type { BotDeps } from "../deps.js";
import { refreshMenu } from "../menu/refresh.js";

const SIZE = 8;
interface Browser {
  token: string;
  path: string;
  children: string[];
  expires: number;
}
const views = new Map<number, Browser>();

function authorized(ctx: Context, deps: BotDeps) {
  return ctx.chat?.type === "private" && deps.cfg.allowedUsers.has(String(ctx.from?.id));
}

export async function makeFolder(parent: string, input: string): Promise<string> {
  const name = input.trim();
  if (!name || name.endsWith(".") || /[<>:"/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]/u.test(name) ||
      /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i.test(name)) {
    throw new Error("Укажите одно имя без пути, например «Мои заметки».");
  }
  if (await realpath(parent) !== parent) throw new Error("Папка изменилась. Откройте её заново.");
  const path = join(parent, name);
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    throw new Error((error as NodeJS.ErrnoException).code === "EEXIST"
      ? "Имя уже занято." : "Не удалось создать папку. Проверьте имя и права доступа.");
  }
  return path;
}

export async function browse(ctx: Context, deps: BotDeps, dir: string, page = 0): Promise<void> {
  if (!authorized(ctx, deps)) {
    await ctx.reply("Проводник доступен в личном чате пользователям из ALLOWED_USERS.");
    return;
  }
  const id = ctx.chat!.id;
  let path: string, names: string[];
  try {
    path = await realpath(dir);
    names = (await readdir(path, { withFileTypes: true }))
      .filter(e => e.isDirectory()).map(e => e.name).sort((a,b) => a.localeCompare(b, "ru"));
  } catch {
    await ctx.reply("Не удалось прочитать папку. Проверьте путь и права доступа.");
    return;
  }
  const token = randomBytes(6).toString("hex");
  const prefix = `dir:${token}:`;
  const pages = Math.max(1, Math.ceil(names.length / SIZE));
  const p = Math.min(page, pages - 1);
  const children = names.slice(p * SIZE, (p + 1) * SIZE);
  const kb = new InlineKeyboard();
  children.forEach((name, i) => kb.text(`📁 ${name.slice(0, 60)}`, prefix + i).row());
  if (pages > 1) {
    if (p) kb.text("←", prefix + "p" + (p - 1));
    kb.text(`${p + 1}/${pages}`, "noop");
    if (p + 1 < pages) kb.text("→", prefix + "p" + (p + 1));
    kb.row();
  }
  if (dirname(path) !== path) kb.text("⬆️ Выше", prefix + "up").text("В корень", prefix + "root").row();
  kb.text("➕ Создать папку", prefix + "create").row()
    .text("✅ Выбрать", prefix + "select").text("Проекты", "m:project");
  await deps.ephemeral.open(ctx);
  views.set(id, { path, children, token, expires: Date.now() + 900_000 });
  await deps.ephemeral.reply(ctx, `📂 ${path}\n\n${names.length ? "Откройте подпапку или выберите эту папку." : "Подпапок нет."}`, { reply_markup: kb });
}

const ASK = "Введите название новой папки в ответ на это сообщение";
export async function askFolder(ctx: Context, deps: BotDeps, parent: string): Promise<void> {
  if (!authorized(ctx, deps)) return void await ctx.reply("Создание папок доступно в личном чате пользователям из ALLOWED_USERS.");
  const path = await realpath(parent).catch(() => undefined);
  if (!path) return void await ctx.reply("Папка недоступна. Откройте /projects.");
  const msg = await ctx.reply(`${ASK}\n📂 ${path}`, { reply_markup: { force_reply: true, input_field_placeholder: "Название папки" } });
  views.set(ctx.chat!.id, { path, token: String(msg.message_id), children: [], expires: Date.now() + 300_000 });
}

export function registerFolders(bot: Bot, deps: BotDeps): void {
  bot.command("mkdir", ctx => askFolder(ctx, deps, deps.registry.get(ctx.chat.id).cwd));
  bot.callbackQuery("browse", async ctx => {
    await ctx.answerCallbackQuery();
    await browse(ctx, deps, deps.registry.get(ctx.chat!.id).cwd);
  });
  bot.callbackQuery(/^dir:([a-f0-9]{12}):(up|root|select|create|p?\d+)$/, async ctx => {
    const id = ctx.chat!.id;
    const view = views.get(id);
    if (!authorized(ctx, deps) || !view || view.token !== ctx.match[1] || view.expires < Date.now()) {
      return void await ctx.answerCallbackQuery({ text: "Откройте /projects заново." });
    }
    const action = ctx.match[2]!;
    if (action === "select") views.delete(id);
    await ctx.answerCallbackQuery();
    if (action === "create") return askFolder(ctx, deps, view.path);
    if (action === "select") {
      try {
        if (await realpath(view.path) !== view.path || !deps.projects.isDirectory(view.path)) throw new Error();
        await deps.registry.controller(id).addNew(view.path, basename(view.path) || view.path);
      } catch {
        return void await ctx.reply("Не удалось открыть проект. Проверьте папку в /projects.");
      }
      await deps.ephemeral.clear(id);
      return refreshMenu(ctx, deps, `📂 Открыт проект: ${view.path}`);
    }
    if (action.startsWith("p")) return browse(ctx, deps, view.path, Number(action.slice(1)));
    if (action === "up") return browse(ctx, deps, dirname(view.path));
    if (action === "root") return browse(ctx, deps, parse(view.path).root);
    const child = view.children[Number(action)];
    if (child) await browse(ctx, deps, join(view.path, child));
  });
  bot.on("message:text", async (ctx, next) => {
    const reply = ctx.message.reply_to_message;
    if (reply?.from?.id !== ctx.me.id || !reply.text?.startsWith(ASK) || ctx.message.text.startsWith("/")) return next();
    const view = views.get(ctx.chat.id);
    if (!authorized(ctx, deps) || !view || view.token !== String(reply.message_id) || view.expires < Date.now()) {
      return void await ctx.reply("Запрос устарел. Откройте /mkdir заново.");
    }
    views.delete(ctx.chat.id);
    let path: string;
    try {
      path = await makeFolder(view.path, ctx.message.text);
    } catch (error) {
      await ctx.reply((error as Error).message);
      return askFolder(ctx, deps, view.path);
    }
    await ctx.reply(`✅ Создана папка: ${path}`);
    await browse(ctx, deps, path);
  });
}
