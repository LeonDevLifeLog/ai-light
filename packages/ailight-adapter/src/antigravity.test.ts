import assert from "node:assert/strict";
import test from "node:test";
import { translate } from "./adapters.js";

const conversationId = "ec33ebf9-0cba-4100-8142-c61503f6c587";
const common = { conversationId, rootConversationId: conversationId };
const ask = { toolCall: { args: {}, id: "tool-1", name: "ask_question" } };
const stop = { fullyIdle: true, terminationReason: "NO_TOOL_CALL" };

function event(hookEventName: string, fields: Record<string, unknown> = {}) {
  return translate("antigravity", { ...common, hookEventName, ...fields })[0];
}

test("native Antigravity hooks track every turn, including questions", () => {
  assert.equal(event("SessionStart"), undefined);
  for (const invocationNum of [0, 1, 0]) {
    const active = event("PreInvocation", { invocationNum });
    assert.equal(active?.state, "WORKING");
    assert.equal(active?.source, "antigravity");
    assert.equal(
      active?.meta.sessionPolicy,
      invocationNum === 0 ? "claim" : "resume"
    );
    assert.ok(active?.session);
    assert.notEqual(active.session, conversationId);
    assert.equal(event("PreToolUse", ask)?.state, "WAITING");
    assert.equal(event("PostToolUse", ask)?.state, "WORKING");
    assert.equal(event("PostInvocation"), undefined);
    const end = event("Stop", stop);
    assert.equal(end?.state, "SUCCESS");
    assert.equal(end?.session, active.session);
    assert.equal(end?.meta.sessionPolicy, "current");
  }
  assert.equal(
    event("PreToolUse", { toolCall: { name: "run_command" } }),
    undefined
  );
  assert.equal(
    event("PostToolUse", { toolCall: { name: "read_file" } }),
    undefined
  );
  assert.equal(event("PreToolUse", { tool_name: "ask_question" }), undefined);
  assert.equal(event("PermissionRequest"), undefined);
  assert.equal(event("UserPromptSubmit"), undefined);
  assert.equal(event("SessionEnd"), undefined);
});

test("only a numeric first invocation can take the light from a different session", () => {
  assert.equal(
    event("PreInvocation", { invocationNum: 0 })?.meta.sessionPolicy,
    "claim"
  );
  for (const invocationNum of [
    1,
    2,
    -1,
    0.5,
    "0",
    false,
    null,
    undefined,
    [],
    {},
  ]) {
    const next = event("PreInvocation", { invocationNum });
    assert.equal(next?.state, "WORKING");
    assert.equal(next?.meta.sessionPolicy, "resume");
  }
  assert.equal(event("PreInvocation")?.meta.sessionPolicy, "resume");
  assert.equal(
    event("PreInvocation", { conversationId: "child", invocationNum: 0 }),
    undefined
  );
  for (const hook of ["PreToolUse", "PostToolUse", "Stop"]) {
    assert.equal(
      event(hook, { ...ask, ...stop, invocationNum: 0 })?.meta.sessionPolicy,
      "current"
    );
  }
});

test("Antigravity only reports unambiguous foreground completion", () => {
  for (const terminationReason of [
    "ERROR",
    "MAX_TOKEN_BUDGET_EXCEEDED",
    "MAX_FORCED_INVOCATIONS",
    "MAX_INVOCATIONS",
  ]) {
    assert.equal(event("Stop", { ...stop, terminationReason })?.state, "ERROR");
  }
  for (const terminationReason of [
    "TERMINAL_CUSTOM_HOOK",
    "TERMINAL_STEP_TYPE",
    "INJECTED_RESPONSE",
    "other",
    undefined,
  ]) {
    assert.equal(event("Stop", { ...stop, terminationReason }), undefined);
  }
  assert.equal(
    event("Stop", { ...stop, terminationReason: "USER_CANCELED" })?.state,
    "IDLE"
  );
  assert.equal(event("Stop", { ...stop, fullyIdle: false })?.state, "WORKING");
  for (const fullyIdle of [null, 0, "true", undefined]) {
    assert.equal(event("Stop", { ...stop, fullyIdle }), undefined);
  }
  assert.equal(event("Stop", { ...stop, error: "private" })?.state, "ERROR");
  assert.equal(event("Stop", { ...stop, error: "" })?.state, "SUCCESS");
  assert.equal(event("Stop", { ...stop, error: [] }), undefined);
  assert.equal(event("Stop"), undefined);
});

test("Antigravity isolates sessions and never forwards the transcript or tool input", () => {
  const secret = "PRIVATE-INPUT";
  const details = {
    ...ask,
    artifactDirectoryPath: secret,
    cwd: secret,
    lastUserInput: secret,
    result: secret,
    toolCall: { ...ask.toolCall, args: { prompt: secret } },
    transcriptPath: secret,
    workspacePaths: [secret],
  };
  const answer = event("PostToolUse", details);
  assert.equal(answer?.state, "WORKING");
  assert.ok(!JSON.stringify(answer).includes(secret));
  for (const fields of [
    { conversationId: "child" },
    { agentId: "helper" },
    { agent_id: "helper" },
    { rootConversationId: "" },
    { rootConversationId: null },
    { conversationId: null },
    { conversationId: "", rootConversationId: "" },
    { conversationId: "../private", rootConversationId: undefined },
  ]) {
    for (const name of ["PreInvocation", "PreToolUse", "PostToolUse", "Stop"]) {
      assert.equal(event(name, { ...stop, ...details, ...fields }), undefined);
    }
  }
  const other = event("PreInvocation", {
    conversationId: "another",
    rootConversationId: "another",
  });
  assert.notEqual(answer?.session, other?.session);
  // Older clients omit rootConversationId. A Stop still needs an active matching session.
  assert.equal(
    event("Stop", { ...stop, rootConversationId: undefined })?.meta
      .sessionPolicy,
    "current"
  );
  for (const input of [
    null,
    false,
    [],
    { hook_event_name: "Stop", ...common, ...stop },
  ]) {
    assert.deepEqual(translate("antigravity", input), []);
  }
});
