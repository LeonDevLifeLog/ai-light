#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type ToolId, translate } from "./adapters.js";
import { AntigravityConfigError } from "./antigravity-config.js";
import { detect, install, uninstall } from "./integrations.js";
import {
  aiLightHome,
  deliver,
  readRuntime,
  shouldSuppressCodexHook,
} from "./runtime.js";

// The desktop ships a single .mjs without the npm package tree.
declare const __AILIGHT_ADAPTER_VERSION__: string | undefined;

function packageVersion() {
  if (typeof __AILIGHT_ADAPTER_VERSION__ === "string") {
    return __AILIGHT_ADAPTER_VERSION__;
  }
  return (
    JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8")
    ) as { version: string }
  ).version;
}

function isTool(value: string | undefined): value is ToolId {
  return (
    value === "antigravity" ||
    value === "claude-code" ||
    value === "codex" ||
    value === "qoder" ||
    value === "trae" ||
    value === "workbuddy"
  );
}

async function stdinJson() {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    if (size <= 1024 * 1024) {
      chunks.push(buffer);
    }
  }
  if (size > 1024 * 1024) {
    throw new Error("INPUT_TOO_LARGE");
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

function output(data: unknown) {
  process.stdout.write(`${JSON.stringify({ data, ok: true })}\n`);
}

async function main() {
  const [command, toolArg, ...options] = process.argv.slice(2);
  const dryRun = options.includes("--dry-run");
  if (command === "version") {
    output({ name: "@ai-light/adapter", version: packageVersion() });
    return;
  }
  if (command === "doctor") {
    const { protocol, transport } = await readRuntime();
    output({
      home: aiLightHome(),
      node: process.execPath,
      runtime: { protocol, transport },
    });
    return;
  }
  if (!isTool(toolArg)) {
    throw new Error("TOOL_NOT_SUPPORTED");
  }
  if (command === "hook" || command === "translate") {
    const payload = await stdinJson();
    clearTimeout(inputTimeout);
    if (
      nativeHook &&
      (payload as { hookEventName?: unknown } | null)?.hookEventName === "Stop"
    ) {
      // Stop requires a string decision. Only "continue" would start another loop.
      nativeResponse = '{"decision":"stop"}';
    }
    if (
      command === "hook" &&
      toolArg === "codex" &&
      (await shouldSuppressCodexHook(payload))
    ) {
      return;
    }
    const events = translate(toolArg, payload);
    if (command === "translate") {
      output(events);
      return;
    }
    for (const event of events) {
      await deliver(event);
    }
    return;
  }
  if (command === "detect") {
    output(await detect(toolArg, fileURLToPath(import.meta.url)));
    return;
  }
  const cliScript = fileURLToPath(import.meta.url);
  if (command === "install" || command === "repair") {
    output(await install(toolArg, cliScript, dryRun));
    return;
  }
  if (command === "uninstall") {
    output(await uninstall(toolArg, dryRun));
    return;
  }
  throw new Error("COMMAND_NOT_SUPPORTED");
}

let nativeResponse = "{}";
const nativeHook =
  process.argv[2] === "hook" && process.argv[3] === "antigravity";
const inputTimeout = nativeHook
  ? setTimeout(
      () => process.stdin.destroy(new Error("INPUT_TIMEOUT")),
      1000
    ).unref()
  : undefined;

main()
  .catch((error: unknown) => {
    if (process.argv[2] === "hook") {
      process.exitCode = 0;
      return;
    }
    const message =
      error instanceof Error && !(error instanceof SyntaxError)
        ? error.message
        : "INVALID_INPUT";
    const code = error instanceof AntigravityConfigError ? error.code : message;
    process.stdout.write(
      `${JSON.stringify({ error: { code, message }, ok: false })}\n`
    );
    process.exitCode = 1;
  })
  .finally(() => {
    clearTimeout(inputTimeout);
    if (nativeHook) {
      process.stdout.write(`${nativeResponse}\n`);
    }
  });
