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
  const home = mkdtempSync(
    join(tmpdir(), "AI Light (测试) & adapter's %PATH% ! $HOME ")
  );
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
    const preload = options.delivery
      ? "antigravity-delivery"
      : "antigravity-file-fault";
    const result = spawnSync(
      process.execPath,
      [
        ...(options.fault || options.delivery
          ? [
              "--import",
              new URL(`../tests/fixtures/${preload}.mjs`, import.meta.url).href,
            ]
          : []),
        options.script ?? script,
        command,
        "antigravity",
        ...(options.args ?? []),
      ],
      {
        cwd: home,
        encoding: "utf8",
        env: {
          ...env,
          AILIGHT_TEST_FAULT: options.fault,
          AILIGHT_TEST_DELIVERY: options.delivery,
        },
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
    if (options.expectedError) {
      // Exact stdout also excludes absolute paths, escaped Windows usernames,
      // configuration contents, extra log lines, causes and stack traces.
      assert.equal(
        result.stdout,
        `${JSON.stringify({ error: options.expectedError, ok: false })}\n`
      );
    }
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

const unsafeError = {
  code: "ANTIGRAVITY_CONFIG_UNSAFE_TO_REWRITE",
  message:
    "无法无损保留现有 Antigravity 配置，已取消操作，原文件未更改。请检查文件编码、重复键及数值精度。",
};

test("unsafe third-party bytes cannot be rewritten on install, repair or independent uninstall", (t) => {
  const { config, desktop, run } = fixture(t);
  run("install");
  const installed = readFileSync(config, "utf8").trim().slice(1, -1);
  const unsafe = [
    '{"opaqueId":9007199254740993}',
    '[{"nested":[9007199254740992]}]',
    "1e400",
    "1e-400",
    "1.0",
    "1e0",
    "-0",
    "0.12345678901234567890123",
    '{"key":1,"key":2}',
    '{"nested":[{"key":1,"\\u006bey":2}]}',
    Buffer.concat([Buffer.from('"bad'), Buffer.of(255), Buffer.from('"')]),
  ];
  for (const command of ["install", "uninstall", "repair"]) {
    for (const value of unsafe) {
      const prefix = command === "install" ? "{" : `{${installed},`;
      const bytes = Buffer.concat([
        Buffer.from(`${prefix}"PRIVATE_CONFIG":`),
        Buffer.from(value),
        Buffer.from("}"),
      ]);
      writeFileSync(config, bytes);
      run(command, { status: 1, expectedError: unsafeError });
      assert.deepEqual(readFileSync(config), bytes);
      assert.deepEqual(readdirSync(dirname(config)), ["hooks.json"]);
      assert.throws(() => readdirSync(join(desktop, "backups")), {
        code: "ENOENT",
      });
    }
  }
  writeFileSync(config, "");
  assert.equal(run("install", { status: 1 }).error.code, "CONFIG_PARSE_FAILED");
  assert.equal(readFileSync(config).length, 0);
});

test("legal escaped text, safe numbers and later third-party changes survive", (t) => {
  const { config, load, run, save } = fixture(t);
  const prior = {
    enabled: false,
    opaqueId: "9007199254740993",
    nested: [{ key: 9_007_199_254_740_991 }, { key: 0.5 }],
    Stop: [{ command: 'echo "one: 1e400" \\ { }' }, { command: "echo �" }],
  };
  writeFileSync(
    config,
    JSON.stringify({ other: prior }).replace("one", "\\u006fne")
  );
  assert.equal(run("install").data.changed, true);
  assert.equal(run("install").data.changed, false);
  assert.deepEqual(load().other, prior);
  const edited = load();
  edited.other.Stop.splice(1, 0, { command: "later" });
  edited.other.nested[0].key = 1;
  edited.extra = { enabled: false, Stop: [{ command: "different" }] };
  save(edited);
  assert.equal(run("uninstall").data.changed, true);
  assert.deepEqual(load(), { other: edited.other, extra: edited.extra });
});

const backupError = {
  code: "ANTIGRAVITY_BACKUP_FAILED",
  message:
    "无法备份 Antigravity 配置，原配置未更改。请检查备份目录是否被文件占用或缺少写入权限后重试。",
};
const writeError = {
  code: "ANTIGRAVITY_CONFIG_WRITE_FAILED",
  message:
    "未能保存 Antigravity 配置。请检查当前配置和写入权限，必要时从备份恢复。",
};

for (const command of ["install", "uninstall"]) {
  test(`${command} distinguishes backup and configuration failures without leaking paths`, (t) => {
    const { config, desktop, load, run, save } = fixture(t);
    run("install");
    const foreign = { command: "PRIVATE_CONFIG" };
    const managed = load()["ai-light"];
    managed.enabled = false;
    managed.Stop = [foreign];
    save({ ...original, "ai-light": managed });
    const before = readFileSync(config, "utf8");
    const backups = join(desktop, "backups");
    const directory = join(backups, "config");
    const unchanged = () => {
      assert.equal(readFileSync(config, "utf8"), before);
      assert.deepEqual(readdirSync(dirname(config)), ["hooks.json"]);
    };
    writeFileSync(backups, "occupied");
    run(command, { status: 1, expectedError: backupError });
    unchanged();
    assert.equal(readFileSync(backups, "utf8"), "occupied");
    rmSync(backups);
    run(command, { status: 1, fault: "backup", expectedError: backupError });
    unchanged();
    assert.deepEqual(readdirSync(directory), []);
    for (const fault of ["temporary", "replace"]) {
      run(command, { status: 1, fault, expectedError: writeError });
      unchanged();
    }
    assert.equal(readdirSync(directory).length, 2);
    for (const name of readdirSync(directory)) {
      assert.equal(readFileSync(join(directory, name), "utf8"), before);
    }
    assert.equal(run(command).data.changed, true);
    const after = load();
    assert.equal(after["ai-light"].enabled, false);
    assert.deepEqual(after["ai-light"].Stop[0], foreign);
    for (const key of Object.keys(original)) {
      assert.deepEqual(after[key], original[key]);
    }
    assert.equal(
      run("detect").data.managedCount,
      command === "install" ? 4 : 0
    );
  });
}

test("directory and partial writes fail without publishing a new configuration", (t) => {
  const { config, desktop, run } = fixture(t);
  rmSync(dirname(config), { recursive: true });
  run("install", { status: 1, fault: "directory", expectedError: writeError });
  assert.throws(() => readFileSync(config), { code: "ENOENT" });
  run("install", { status: 1, fault: "temporary", expectedError: writeError });
  assert.throws(() => readFileSync(config), { code: "ENOENT" });
  assert.throws(() => readdirSync(join(desktop, "backups")), {
    code: "ENOENT",
  });
  assert.deepEqual(readdirSync(dirname(config)), []);
});

for (const mode of ["install", "uninstall", "new"]) {
  test(`${mode}: a successful rename never cleans up a missing temporary file`, (t) => {
    const { config, desktop, run, save, load } = fixture(t);
    const command = mode === "uninstall" ? "uninstall" : "install";
    if (mode === "uninstall") {
      run("install");
      save({ ...original, ...load() });
    } else if (mode === "install") {
      save(original);
    }
    const before = mode === "new" ? undefined : readFileSync(config);
    const backups = join(desktop, "backups", "config");
    const result = run(command, { fault: "cleanup" });
    assert.equal(result.ok, true);
    assert.equal(result.data.changed, true);
    assert.equal(run("detect").data.managedCount, mode === "uninstall" ? 0 : 4);
    assert.deepEqual(readdirSync(dirname(config)), ["hooks.json"]);
    assert.throws(() => readFileSync(join(desktop, "cleanup-attempted")), {
      code: "ENOENT",
    });
    if (mode === "uninstall") {
      assert.deepEqual(load(), original);
    }
    const after = readFileSync(config);
    assert.equal(run(command, { fault: "cleanup" }).data.changed, false);
    assert.deepEqual(readFileSync(config), after);
    if (before) {
      const names = readdirSync(backups);
      assert.equal(names.length, 1);
      assert.deepEqual(readFileSync(join(backups, names[0])), before);
    } else {
      assert.throws(() => readdirSync(backups), { code: "ENOENT" });
    }
  });
}

for (const fault of [
  "replace+cleanup",
  "temporary+cleanup",
  "changed+cleanup",
  "collision",
]) {
  test(`failed ${fault} preserves the first error, original and backup`, (t) => {
    const { config, desktop, run, save } = fixture(t);
    save(original);
    const before = readFileSync(config);
    const expectedError =
      fault === "changed+cleanup"
        ? { code: "CONFIG_CHANGED", message: "CONFIG_CHANGED" }
        : writeError;
    run("install", { status: 1, fault, expectedError });
    assert.deepEqual(readFileSync(config), before);
    const backups = join(desktop, "backups", "config");
    const names = readdirSync(backups);
    assert.equal(names.length, 1);
    assert.deepEqual(readFileSync(join(backups, names[0])), before);
    const leftovers = readdirSync(dirname(config)).filter((name) =>
      name.endsWith(".tmp")
    );
    assert.equal(leftovers.length, 1);
    const bytes = readFileSync(join(dirname(config), leftovers[0]), "utf8");
    if (fault === "collision") {
      assert.equal(bytes, "foreign");
    } else {
      assert.equal(
        readFileSync(join(desktop, "cleanup-attempted"), "utf8"),
        "yes"
      );
      if (fault === "temporary+cleanup") {
        assert.equal(bytes, "partial");
      } else {
        assert.ok(JSON.parse(bytes)["ai-light"]);
      }
    }
  });
}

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
  let expected = 0;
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
    expected += 1;
    assert.equal(received.length, expected);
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
  for (const invocationNum of [1, 2, "0", false, -1, undefined]) {
    await fire(group.PreInvocation[0].command, {
      ...common,
      hookEventName: "PreInvocation",
      invocationNum,
    });
    expected += 1;
    assert.equal(received.length, expected);
    assert.equal(received.at(-1).body.meta.sessionPolicy, "resume");
  }
  assert.equal(received.length, cases.length + 6);
});

const awaitedFetch = /\bawait\s+(?=fetch\s*\()/;
const exchangeSteps = {
  response: ["server-sent", "client-received"],
  timeout: ["deadline-300", "client-aborted"],
  late: ["deadline-300", "client-aborted"],
  disconnect: ["connection-error"],
  redirect: ["server-sent", "redirect-rejected"],
};

function replayDelivery(t, scenario, removeWait = false) {
  const { desktop, run, script } = fixture(t);
  writeFileSync(
    join(desktop, "runtime.json"),
    JSON.stringify({
      protocol: { max: 1, min: 1 },
      transport: { host: "127.0.0.1", port: 1, type: "http" },
    })
  );
  if (removeWait) {
    // Mutate only this test's disposable copy. Do not change the bundle.
    const cli = readFileSync(script, "utf8");
    const mutant = cli.replace(awaitedFetch, "");
    assert.ok(mutant !== cli, "Expected an awaited fetch");
    writeFileSync(script, mutant);
  }
  const input = JSON.stringify({
    ...common,
    hookEventName: "Stop",
    fullyIdle: true,
    terminationReason: "NO_TOOL_CALL",
  });
  assert.deepEqual(run("hook", { delivery: scenario, input }), {
    decision: "stop",
  });
  const trace = JSON.parse(readFileSync(join(desktop, "trace.json"), "utf8"));
  t.diagnostic(
    `Controlled ${removeWait ? "without await" : scenario}: ${trace.join(" > ")}`
  );
  return trace;
}

function assertDeliveryOrder(scenario, trace) {
  assert.deepEqual(trace, [
    "armed-300",
    "request",
    "pending-299",
    ...exchangeSteps[scenario],
    "cleared",
    "stdout",
    ...(scenario === "late" ? ["server-sent-late"] : []),
    "exit",
  ]);
}

for (const scenario of Object.keys(exchangeSteps)) {
  test(`embedded Hook waits for a single delivery: ${scenario}`, (t) => {
    assertDeliveryOrder(scenario, replayDelivery(t, scenario));
  });
}

test("the order check rejects a CLI that does not await fetch", (t) => {
  const trace = replayDelivery(t, "response", true);
  assert.ok(trace.includes("stdout") && trace.includes("client-received"));
  assert.ok(trace.indexOf("stdout") < trace.indexOf("client-received"));
  assert.throws(() => assertDeliveryOrder("response", trace), {
    code: "ERR_ASSERTION",
  });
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
