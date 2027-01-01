import { SessionRuntime } from "../src/bot/session-runtime.js";
import { itemToUpdates } from "../src/acp/translate.js";
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { StatusPanel } from "../src/bot/menu/status-panel.js";
import { CompactStreamer } from "../src/stream/compact.js";
import { commandPages, registerCommandCards } from "../src/bot/command-card.js";
import { activityLabel } from "../src/render/activity.js";
import { compactKeyboard } from "../src/bot/menu/keyboard.js";

test("folder keyboard stays compact", () => {
  assert.deepEqual(compactKeyboard().keyboard.map(row => row.map(b => b.text)),
    [["☰ Меню", "📁 Создать папку", "⏹ Стоп"]]);
});

test("command status omits arbitrary arguments", () => {
  const title = "/bin/bash -lc 'npm run build --token=secret'";
  assert.equal(activityLabel({ sessionUpdate: "command_started", title, kind: "execute" }),
    "💻 Команда · npm run");
});

function mockStream() {
  const messages: { text: string; opts: any }[] = [];
  const api = {
    async sendMessage(_: number, text: string, opts: any) {
      await delay(messages.length ? 1 : 15);
      messages.push({ text, opts });
      return { message_id: messages.length };
    },
  };
  return { messages, stream: new CompactStreamer(api as any, 33, 99) };
}

test("separate replies and a permanent command remain in order", async () => {
  const { stream, messages } = mockStream();
  stream.appendThought("hidden");
  stream.appendOutput("Раз");
  stream.appendOutput(" два {progress: 45%}");
  stream.finishMessage();
  stream.appendOutput("Проверяю");
  stream.addTool("💻 Команда · git status", "git status --short");
  stream.appendOutput("Готово");
  await stream.finalize();
  await stream.finalize();
  assert.deepEqual(messages.map(m => m.text), ["Раз два", "Проверяю", "💻 Команда · git status", "Готово"]);
  assert.ok(messages.every(m => m.opts.reply_parameters.message_id === 99));
  assert.equal(messages[2]!.opts.reply_markup.inline_keyboard[0][0].text, "Показать");
});

test("command expansion uses literal bash entities, paging and chat isolation", async () => {
  const { stream, messages } = mockStream();
  const cmd = "printf '<>& `test`'\n" + "🍓".repeat(2200);
  stream.addTool("Команда · printf", cmd);
  assert.equal(stream.hasOutput, true);
  await stream.finalize();
  assert.equal(messages.length, 1);
  let click: any;
  registerCommandCards({ callbackQuery(_: RegExp, callback: any) { click = callback; } } as any);
  const edits: any[] = [];
  const tap = (action: string, chat = 33) => click({
    match: ["", action],
    callbackQuery: { message: { chat: { id: chat }, message_id: 1, text: "Команда · printf" } },
    answerCallbackQuery() {},
    editMessageText(text: string, opts: any) { edits.push({ text, opts }); },
  });
  await tap("0", 44);
  await tap("1000");
  assert.equal(edits.length, 0);
  await tap("0");
  await tap("1");
  let restored = "";
  for (const { text, opts } of edits) {
    const entity = opts.entities[0];
    assert.equal(entity.language, "bash");
    assert.equal(entity.type, "pre");
    assert.ok(text.length <= 4096);
    restored += text.slice(entity.offset, entity.offset + entity.length);
  }
  assert.equal(restored, cmd);
  await tap("hide");
  assert.equal(edits[2].text, "Команда · printf");
  assert.equal(edits[2].opts.reply_markup.inline_keyboard[0][0].text, "Показать");
});

test("common credentials are masked before display", () => {
  const cmd = 'TOKEN=abc123 curl -H "Authorization: Bearer abc123" https://user:abc123@example.org --password "abc123 value"';
  assert.doesNotMatch(commandPages(cmd).join(""), /abc123/);
});

test("long response keeps deltas arriving during send", async () => {
  const { stream, messages } = mockStream();
  stream.appendOutput("а".repeat(5000));
  stream.finishMessage();
  await delay(5);
  stream.appendOutput("Конец");
  await stream.finalize();
  assert.equal(messages.map(m => m.text).join("").replace(/\s/g, ""), "а".repeat(5000) + "Конец");
});

test("idle panel stays pinned and edits clear controls during a turn", async () => {
  const events: string[] = [];
  const settings = {};
  const runtime = {
    reasoning: "high", isBusy: false, queueLength: 0, model: "codex",
    contextInfo: () => ({ contextUsagePercentage: 42 }),
  };
  const api = {
    sendMessage(chat: number, text: string, opts: any) {
      assert.match(text, /Ожидание/);
      assert.equal(opts.reply_markup, undefined);
      events.push("send");
      return { message_id: 17 };
    },
    pinChatMessage() { events.push("pin"); },
    editMessageText(chat: number, id: number, text: string, opts: any) {
      assert.equal(id, 17);
      assert.match(text, /Выполняется/);
      assert.match(text, /Контекст: 42%/);
      assert.deepEqual(opts.reply_markup.inline_keyboard, []);
      events.push("edit");
    },
  };
  const panel = new StatusPanel(api as any, {
    get: () => settings, update: (_: number, patch: object) => Object.assign(settings, patch),
  } as any, {
    get: () => runtime, controller: () => ({ count: () => 1 }), subagentSummaryForChat: () => "",
  } as any);
  await panel.refresh(1);
  runtime.isBusy = true;
  await panel.refresh(1);
  assert.deepEqual(events, ["send", "pin", "edit"]);
});

test("runtime emits one card per command plus one failure notice", async () => {
  const { stream, messages } = mockStream();
  const rt = Object.assign(Object.create(SessionRuntime.prototype), {
    sessionId: "test", foreground: true, busy: true, streamer: stream,
    cfg: { compactOutput: true, showToolCalls: true }, shownToolIds: new Set(), imageScanText: "",
  });
  for (const status of ["completed", "failed"]) {
    const [update] = itemToUpdates({ type: "commandExecution", id: status, status, command: "git status --short" });
    rt.onUpdate("test", { ...update, sessionUpdate: "command_started", status: "in_progress" });
    rt.onUpdate("test", update);
    rt.onUpdate("test", update);
  }
  await stream.finalize();
  assert.deepEqual(messages.map(m => m.text), ["💻 Команда · git status", "💻 Команда · git status", "❌ Ошибка команды · git status"]);
  assert.equal(messages.filter(m => m.opts.reply_markup).length, 2);
});
