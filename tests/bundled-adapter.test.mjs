// Executed by the desktop build on every release platform. Move just the file
// embedded by Rust into a path with shell metacharacters and no package.json.
import assert from "node:assert/strict";
import { exec, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

const source = new URL(
  "../packages/ailight-adapter/dist/desktop/cli.mjs",
  import.meta.url
);
const manifest = JSON.parse(
  readFileSync(
    new URL("../packages/ailight-adapter/package.json", import.meta.url),
    "utf8"
  )
);
const original = {
  "my-linter": {
    enabled: true,
    PostToolUse: [{ matcher: "read_file", hooks: [{ command: "my-linter" }] }],
  },
  "old-task": {
    Stop: [
      {
        command: "my-script --managed-by ai-light --schema 1",
        type: "command",
      },
    ],
  },
};
const common = { conversationId: "test-main", rootConversationId: "test-main" };

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "AI Light (测试) & adapter's "));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const desktop = join(home, ".ailight");
  const config = join(home, ".gemini", "config", "hooks.json");
  const script = join(desktop, "antigravity-adapter", "cli.mjs");
  mkdirSync(dirname(script), { recursive: true });
  mkdirSync(dirname(config), { recursive: true });
  copyFileSync(source, script);
  const env = {
    ...process.env,
    AILIGHT_HOME: desktop,
    AILIGHT_TEST_USER_HOME: home,
    HOME: home,
    USERPROFILE: home,
  };
  const run = (command, options = {}) => {
    const result = spawnSync(
      process.execPath,
      [
        options.script ?? script,
        command,
        "antigravity",
        ...(options.args ?? []),
      ],
      {
        cwd: home,
        encoding: "utf8",
        env,
        input: options.input ?? "",
        timeout: 5000,
      }
    );
    assert.equal(
      result.status,
      options.status ?? 0,
      result.stderr || result.stdout
    );
    assert.equal(result.stderr, "");
    return JSON.parse(result.stdout);
  };
  const load = () => JSON.parse(readFileSync(config, "utf8"));
  const save = (value) => writeFileSync(config, JSON.stringify(value));
  const fire = (command, input) =>
    new Promise((resolve, reject) => {
      const child = exec(
        command,
        { cwd: dirname(config), env, timeout: 5000, windowsHide: true },
        (error, stdout, stderr) => {
          const neutral =
            input.hookEventName === "Stop" ? '{"decision":"stop"}' : "{}";
          if (error || stderr || stdout.trim() !== neutral) {
            reject(error ?? new Error("Expected a neutral Hook response"));
            return;
          }
          resolve();
        }
      );
      child.stdin.on("error", reject);
      child.stdin.end(JSON.stringify(input));
    });
  return { config, desktop, fire, home, load, run, save, script };
}

test("embedded Adapter installs, repairs and removes only its four native handlers", (t) => {
  const { config, desktop, home, load, run, save, script } = fixture(t);
  const bytes = readFileSync(script);
  t.diagnostic(
    `Embedded CLI bytes=${bytes.length} prefix=${bytes.subarray(0, 24).toString("hex")} sha256=${createHash("sha256").update(bytes).digest("hex")}`
  );
  assert.deepEqual(run("version").data, {
    name: "@ai-light/adapter",
    version: manifest.version,
  });
  assert.equal(run("uninstall").data.changed, false);
  assert.deepEqual(readdirSync(dirname(config)), []);
  save(original);
  const before = readFileSync(config, "utf8");
  assert.equal(run("install", { args: ["--dry-run"] }).data.changed, true);
  assert.equal(readFileSync(config, "utf8"), before);
  assert.equal(run("install").data.path, config);
  const backupDir = join(desktop, "backups", "config");
  assert.equal(
    readFileSync(join(backupDir, readdirSync(backupDir)[0]), "utf8"),
    before
  );
  assert.equal(run("install").data.changed, false);
  assert.equal(readdirSync(backupDir).length, 1);
  const status = run("detect").data;
  assert.equal(status.connected, true);
  assert.equal(status.managedCount, 4);
  const updated = join(home, "updated script.mjs");
  copyFileSync(script, updated);
  assert.equal(run("detect", { script: updated }).data.connected, false);
  assert.equal(run("repair", { script: updated }).data.changed, true);
  assert.equal(run("detect", { script: updated }).data.connected, true);
  assert.equal(run("detect", { script: updated }).data.managedCount, 4);
  assert.equal(run("uninstall").data.changed, true);
  assert.deepEqual(load(), original);
  assert.equal(run("uninstall").data.changed, false);
});

test("disabled definitions, shared groups, damaged JSON and name collisions survive", (t) => {
  const { config, load, run, save } = fixture(t);
  const foreign = { command: "third-party", type: "command" };
  const conflict = { "ai-light": { Stop: [foreign] } };
  save(conflict);
  assert.equal(
    run("install", { status: 1 }).error.code,
    "ANTIGRAVITY_NAME_CONFLICT"
  );
  assert.equal(run("uninstall").data.changed, false);
  assert.deepEqual(load(), conflict);
  writeFileSync(config, "{damaged");
  for (const command of ["detect", "install", "uninstall"]) {
    assert.equal(run(command, { status: 1 }).error.code, "CONFIG_PARSE_FAILED");
    assert.equal(readFileSync(config, "utf8"), "{damaged");
  }
  save(original);
  run("install");
  const mixed = load();
  const group = mixed["ai-light"];
  group.enabled = false;
  group.Stop = [foreign];
  group.PreToolUse[0].hooks.push(foreign);
  save(mixed);
  assert.equal(run("detect").data.connected, false);
  run("repair");
  assert.equal(run("detect").data.reason, "disabled");
  assert.equal(load()["ai-light"].enabled, false);
  run("uninstall");
  assert.deepEqual(load(), {
    ...original,
    "ai-light": {
      enabled: false,
      PreToolUse: [{ hooks: [foreign], matcher: "ask_question" }],
      Stop: [foreign],
    },
  });
});

test("generated shell commands deliver redacted events and neutral responses", async (t) => {
  const { desktop, fire, load, run } = fixture(t);
  run("install");
  const group = load()["ai-light"];
  assert.deepEqual(Object.keys(group).sort(), [
    "PostToolUse",
    "PreInvocation",
    "PreToolUse",
    "Stop",
  ]);
  for (const key of ["PreToolUse", "PostToolUse"]) {
    assert.equal(group[key][0].matcher, "ask_question");
    assert.equal(group[key][0].hooks[0].timeout, 2);
  }
  const received = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk.toString();
    });
    request.on("end", () => {
      received.push({
        auth: request.headers.authorization,
        body: JSON.parse(body),
        url: request.url,
      });
      response.end("{}");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const runtime = {
    authToken: "isolated",
    protocol: { max: 1, min: 1 },
    transport: { host: "127.0.0.1", port: server.address().port, type: "http" },
  };
  writeFileSync(join(desktop, "runtime.json"), JSON.stringify(runtime));
  assert.ok(!JSON.stringify(run("doctor")).includes(runtime.authToken));
  const secret = "NEVER-FORWARD";
  const toolCall = { args: { text: secret }, name: "ask_question" };
  const cases = [
    ["PreInvocation", { invocationNum: 0 }, "WORKING"],
    ["PreToolUse", { toolCall }, "WAITING"],
    ["PostToolUse", { result: secret, toolCall }, "WORKING"],
    [
      "Stop",
      { fullyIdle: false, terminationReason: "NO_TOOL_CALL" },
      "WORKING",
    ],
    ["Stop", { fullyIdle: true, terminationReason: "NO_TOOL_CALL" }, "SUCCESS"],
    ["PreInvocation", { invocationNum: 0 }, "WORKING"],
    [
      "Stop",
      { error: secret, fullyIdle: true, terminationReason: "ERROR" },
      "ERROR",
    ],
  ];
  for (const [hookEventName, fields, state] of cases) {
    const entry = group[hookEventName][0];
    const handler = entry.hooks?.[0] ?? entry;
    await fire(handler.command, {
      ...common,
      ...fields,
      hookEventName,
      lastUserInput: secret,
      cwd: secret,
    });
    const message = received.at(-1);
    assert.equal(message?.body.state, state);
    assert.equal(message.auth, "Bearer isolated");
    assert.equal(message.url, "/hook");
    assert.equal(message.body.source, "antigravity");
    assert.equal(message.body.session, received[0].body.session);
    assert.equal(
      message.body.meta.sessionPolicy,
      hookEventName === "PreInvocation" ? "claim" : "current"
    );
    assert.ok(!JSON.stringify(message.body).includes(secret));
    assert.ok(!JSON.stringify(message.body).includes(common.conversationId));
  }
  await fire(group.Stop[0].command, {
    ...common,
    conversationId: "child",
    hookEventName: "Stop",
    fullyIdle: true,
    terminationReason: "NO_TOOL_CALL",
  });
  assert.equal(received.length, cases.length);
});

test("the Hook does not follow redirects or hold up the agent on a stalled service", async (t) => {
  const { desktop, fire, load, run } = fixture(t);
  run("install");
  const command = load()["ai-light"].PreInvocation[0].command;
  const paths = [];
  const server = createServer((request, response) => {
    paths.push(request.url);
    if (paths.length === 1) {
      response.writeHead(307, { Location: "/elsewhere" });
      response.end();
    }
    // The next request deliberately gets no response.
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  writeFileSync(
    join(desktop, "runtime.json"),
    JSON.stringify({
      protocol: { max: 1, min: 1 },
      transport: {
        host: "127.0.0.1",
        port: server.address().port,
        type: "http",
      },
    })
  );
  for (const invocationNum of [0, 1]) {
    await fire(command, {
      ...common,
      hookEventName: "PreInvocation",
      invocationNum,
    });
  }
  assert.deepEqual(paths, ["/hook", "/hook"]);
});

test("bad input, unreachable desktop and invalid transport cannot interfere with the host", (t) => {
  const { desktop, run } = fixture(t);
  const valid = JSON.stringify({ ...common, hookEventName: "PreInvocation" });
  for (const input of [
    valid,
    "not-json",
    "null",
    "x".repeat(1024 * 1024 + 1),
    "{}",
  ]) {
    assert.deepEqual(run("hook", { input }), {});
  }
  const stop = JSON.stringify({
    ...common,
    hookEventName: "Stop",
    fullyIdle: true,
    terminationReason: "NO_TOOL_CALL",
  });
  assert.deepEqual(run("hook", { input: stop }), { decision: "stop" });
  const runtime = join(desktop, "runtime.json");
  for (const host of ["127.0.0.1", "example.invalid"]) {
    writeFileSync(
      runtime,
      JSON.stringify({
        protocol: { max: 1, min: 1 },
        transport: { host, port: 1, type: "http" },
      })
    );
    assert.deepEqual(run("hook", { input: valid }), {});
    assert.deepEqual(run("hook", { input: stop }), { decision: "stop" });
  }
});
