import test from "node:test";
import assert from "node:assert/strict";
import { decideApproval } from "../src/acp/approvals.js";
import { PermissionService } from "../src/bot/permission-service.js";

const exec = "item/commandExecution/requestApproval";
function fixture(chatId = 42, owners = ["42"], subagent = false) {
  const prompts: string[] = [];
  const registry = {
    describeSession: () => ({ chatId, controlled: !subagent, subagent }),
    get: () => ({ sessionId: "a" }),
  };
  const api = {
    async sendMessage(_: number, text: string) {
      prompts.push(text);
      const n = prompts.length;
      setImmediate(() => service.resolveChoice(String(n), 2));
      return { message_id: n };
    },
  };
  const service = new PermissionService(api as any, registry as any, new Set(owners));
  const run = (method = exec, threadId = "a") =>
    decideApproval(method, { threadId, command: "echo test" }, false, p => service.handle(p));
  return { prompts, run };
}

test("auto-approve commands across sessions and concurrent requests", async () => {
  const { prompts, run } = fixture();
  assert.deepEqual(await Promise.all(["a", "b", "a"].map(id => run(exec, id))), ["accept", "accept", "accept"]);
  assert.equal(prompts.length, 0);
});

test("groups, other chats, subagents and empty allowlists still prompt", async () => {
  for (const { prompts, run } of [fixture(-42, ["-42"]), fixture(7), fixture(42, ["42"], true), fixture(42, [])]) {
    assert.equal(await run(), "decline");
    assert.equal(prompts.length, 1);
  }
});

test("file changes, unknown approvals and missing thread ids still prompt", async () => {
  const { prompts, run } = fixture();
  assert.equal(await run("item/fileChange/requestApproval"), "decline");
  assert.equal(await run("item/other/requestApproval"), "decline");
  assert.equal(await run(exec, ""), "decline");
  assert.equal(prompts.length, 3);
});
