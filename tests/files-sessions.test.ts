import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, stat, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { browse, registerFolders, makeFolder } from "../src/bot/handlers/folders.js";
import { sessionList } from "../src/bot/handlers/session-list.js";
import { readFirstPrompt, latestTopic } from "../src/sessions/history.js";

test("folder creation rejects collisions, paths, and symlinks", async t => {
  const dir = await mkdtemp(join(tmpdir(), "bot-folders-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const create = (name: string) => makeFolder(dir, name);
  const responses = await Promise.allSettled([create("Мой проект"), create("Мой проект")]);
  assert.equal(responses.filter(r => r.status === "fulfilled").length, 1);
  assert.ok((await stat(join(dir, "Мой проект"))).isDirectory());
  await symlink(join(dir, "Мой проект"), join(dir, "link"));
  await assert.rejects(create("link"), /занято/);
  await assert.rejects(makeFolder(join(dir, "link"), "child"), /изменилась/);
  for (const name of ["", ".", "..", "../escape", "/abs", "a\\b", "C:foo", "NUL.txt", "a."]) {
    await assert.rejects(create(name), /Укажите/);
  }
});

test("first and latest topics exclude injected instructions", async t => {
  const dir = await mkdtemp(join(tmpdir(), "bot-topic-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "log");
  await writeFile(path, ["# AGENTS.md instructions for /repo", "(Use maximum rigor: check.)\n\nНачало",
    "Исправь\nменю\n\nTelegram file delivery: if the user requests a file..."].map(text =>
    JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } })
  ).join("\n"));
  assert.equal(readFirstPrompt(path), "Начало");
  assert.equal(latestTopic(path), "Исправь меню");
});

test("one page fits Telegram and keeps numbered actions aligned", () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({
    project: "😀".repeat(200), topic: "😀".repeat(300), callback: "detail:" + i,
    running: { projectName: "p", foreground: i === 0, busy: true, unread: 2, progress: 50 },
  }));
  const { text, keyboard } = sessionList("Сессии", rows);
  assert.ok(text.length < 4096);
  assert.match(text, /📍 Здесь/);
  assert.match(text, /работает · 50% · 📩 2/);
  assert.deepEqual(keyboard.inline_keyboard.flat().map((b: any) => b.callback_data), rows.map(r => r.callback));
});


import { AcpClient } from "../src/acp/client.js";

test("browse, reject stale buttons, go up and select exactly once", async t => {
  const dir = await mkdtemp(join(tmpdir(), "bot-view-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const child = await makeFolder(dir, "Вложенная");
  let handler: any, buttons: any[], message = "";
  const register = () => registerFolders({ command() {}, on() {}, callbackQuery(pattern: unknown, fn: any) {
    if (pattern instanceof RegExp) handler = (ctx: any, data: string) => fn({ ...ctx, match: pattern.exec(data) });
  }} as any, deps);
  const selected: string[] = [];
  const deps: any = {
    cfg: { allowedUsers: new Set(["3"]) },
    ephemeral: { open() {}, clear() {}, reply(_: any, title: string, opts: any) {
      message = title;
      buttons = opts.reply_markup.inline_keyboard.flat();
    }},
    projects: { isDirectory: () => true },
    statusPanel: { refresh() {} },
    registry: { controller: () => ({ addNew: (path: string) => selected.push(path) }) },
  };
  const ctx: any = { chat: { id: 3, type: "private" }, from: { id: 3 }, answerCallbackQuery() {}, reply() {} };
  const button = (label: string) => buttons.find(b => b.text.includes(label)).callback_data;
  register();
  await browse(ctx, deps, dir);
  const stale = button("Выбрать");
  await handler(ctx, button("Вложенная"));
  assert.ok(message.includes(child));
  await handler(ctx, stale);
  await handler(ctx, button("Выше"));
  assert.ok(!message.includes(child));
  assert.deepEqual(selected, []);
  const select = button("Выбрать");
  await handler(ctx, select);
  await handler(ctx, select);
  assert.deepEqual(selected, [dir]);
});

test("strict and ordinary Codex turns use separate permissions", async () => {
  const client: any = new AcpClient({ workspace: "/repo", trustAllTools: true } as any);
  const requests: any[] = [], responses: any[] = [];
  client.request = async (method: string, params: any) => {
    requests.push({ method, params });
    return { thread: { id: "strict" } };
  };
  client.send = (response: any) => responses.push(response);
  await client.newSession("/repo", true);
  await client.loadSession("strict", "/repo", true);
  const a = client.prompt("strict", [], true);
  const b = client.prompt("normal", [], false);
  try {
    assert.equal(requests[0].params.sandbox, "workspace-write");
    assert.equal(requests[1].params.sandbox, "workspace-write");
    assert.equal(requests[2].params.approvalPolicy, "never");
    assert.deepEqual(requests[2].params.sandboxPolicy, { type: "workspaceWrite", networkAccess: false,
      writableRoots: ["/repo"], excludeTmpdirEnvVar: true, excludeSlashTmp: true });
    assert.equal(requests[3].params.sandboxPolicy.type, "dangerFullAccess");
    for (const threadId of ["strict", "normal"]) {
      await client.respondToServerRequest(1, "item/commandExecution/requestApproval", { threadId });
    }
    assert.deepEqual(responses.map(r => r.result.decision), ["decline", "accept"]);
  } finally {
    for (const id of ["strict", "normal"]) client.finishTurn(id, "resolve", {});
    await Promise.all([a, b]);
  }
});
