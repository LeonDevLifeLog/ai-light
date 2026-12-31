import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { ToolId } from "./adapters.js";
import {
  AntigravityConfigError,
  AntigravityHooks,
} from "./antigravity-config.js";
import { aiLightHome } from "./runtime.js";

interface HookHandler {
  args?: string[];
  command: string;
  commandWindows?: string;
  timeout?: number;
  type: "command";
}

interface HookGroup {
  hooks: HookHandler[];
  matcher?: string;
}

interface ToolConfig {
  hooks?: Record<string, HookGroup[]>;
  version?: number;
  [key: string]: unknown;
}

const MANAGED_ARGS = ["--managed-by", "ai-light", "--schema", "1"];

type GroupedTool = Exclude<ToolId, "antigravity">;
const EVENTS: Record<
  GroupedTool,
  Array<{ event: string; matcher?: string }>
> = {
  "claude-code": [
    { event: "SessionStart" },
    { event: "UserPromptSubmit" },
    { event: "PreToolUse", matcher: "AskUserQuestion|ExitPlanMode" },
    { event: "PermissionRequest" },
    { event: "PermissionDenied" },
    { event: "Elicitation" },
    { event: "ElicitationResult" },
    {
      event: "Notification",
      matcher:
        "permission_prompt|elicitation_dialog|elicitation_url_dialog|elicitation_complete|elicitation_response|agent_needs_input",
    },
    { event: "PostToolBatch" },
    { event: "PostToolUseFailure" },
    { event: "Stop" },
    { event: "StopFailure" },
    { event: "SessionEnd" },
  ],
  codex: [
    { event: "SessionStart", matcher: "startup|resume" },
    { event: "UserPromptSubmit" },
    { event: "PermissionRequest" },
    { event: "Stop" },
    { event: "SessionEnd" },
  ],
  qoder: [
    { event: "SessionStart" },
    { event: "UserPromptSubmit" },
    { event: "PermissionRequest" },
    { event: "PermissionDenied" },
    { event: "Elicitation" },
    { event: "ElicitationResult" },
    { event: "PostToolUseFailure" },
    { event: "Stop" },
    { event: "StopFailure" },
    { event: "SessionEnd" },
  ],
  trae: [
    { event: "SessionStart" },
    { event: "UserPromptSubmit" },
    { event: "PreToolUse", matcher: "AskUserQuestion" },
    { event: "PostToolUse" },
    { event: "Stop" },
    {
      event: "Notification",
      matcher:
        "idle_prompt|permission_prompt|document_review|ask_user_question|browser_interaction",
    },
  ],
  workbuddy: [
    { event: "SessionStart", matcher: "startup" },
    { event: "UserPromptSubmit" },
    { event: "PreToolUse", matcher: "AskUserQuestion|ExitPlanMode" },
    { event: "Stop" },
    { event: "SessionEnd", matcher: "other" },
  ],
};

export function configPath(tool: ToolId, env = process.env) {
  const userHome = env.AILIGHT_TEST_USER_HOME || homedir();
  if (tool === "antigravity") {
    return join(userHome, ".gemini", "config", "hooks.json");
  }
  if (tool === "claude-code") {
    return join(userHome, ".claude", "settings.json");
  }
  if (tool === "workbuddy") {
    return join(userHome, ".workbuddy", "settings.json");
  }
  if (tool === "qoder") {
    return join(userHome, ".qoder", "settings.json");
  }
  if (tool === "trae") {
    return join(userHome, ".trae-cn", "hooks.json");
  }
  return join(userHome, ".codex", "hooks.json");
}

async function directoryExists(path: string) {
  try {
    return (await stat(path)).isDirectory();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

export async function configPaths(tool: ToolId, env = process.env) {
  if (tool !== "qoder") {
    return [configPath(tool, env)];
  }
  const userHome = env.AILIGHT_TEST_USER_HOME || homedir();
  const defaultDirectory = join(userHome, ".qoder");
  const directories = [defaultDirectory, join(userHome, ".qoder-cn")];
  const existing = (
    await Promise.all(
      directories.map(async (directory) => ({
        directory,
        exists: await directoryExists(directory),
      }))
    )
  ).filter((item) => item.exists);
  const targets =
    existing.length > 0 ? existing : [{ directory: defaultDirectory }];
  return targets.map((item) => join(item.directory, "settings.json"));
}

function isManaged(handler: HookHandler) {
  if (handler.type !== "command") {
    return false;
  }
  if (Array.isArray(handler.args)) {
    return MANAGED_ARGS.every((part) => handler.args?.includes(part));
  }
  return MANAGED_ARGS.every((part) => handler.command.includes(part));
}

function quotePosix(value: string) {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function quotePowerShell(value: string) {
  return `'${value.replaceAll("'", "''")}'`;
}

function windowsPowerShellCommand(
  executable: string,
  args: string[],
  native = false
) {
  const script = `& ${[executable, ...args].map(quotePowerShell).join(" ")}`;
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  return [
    "powershell.exe",
    "-NoLogo",
    "-NoProfile",
    "-NonInteractive",
    ...(native ? [] : ["-ExecutionPolicy", "Bypass"]),
    "-EncodedCommand",
    encoded,
  ].join(" ");
}

const NATIVE_SUFFIX = ["hook", "antigravity", ...MANAGED_ARGS];
const NATIVE_MARKER = ` ${NATIVE_SUFFIX.map(quotePosix).join(" ")}`;
const WINDOWS_PREFIX =
  "powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand ";
const POSIX_PATHS = /^'(?:[^']|'\\'')+' '(?:[^']|'\\'')+'$/;
const WINDOWS_PATHS = /^& '(?:[^']|'')+' '(?:[^']|'')+'$/;

function antigravityCommand(cliScript: string) {
  const args = [cliScript, ...NATIVE_SUFFIX];
  return process.platform === "win32"
    ? windowsPowerShellCommand(process.execPath, args, true)
    : [process.execPath, ...args].map(quotePosix).join(" ");
}

const antigravityHooks = new AntigravityHooks((command) => {
  // Match both complete quoted paths and the exact suffix, including after
  // a Node upgrade. A name or a partial marker cannot prove ownership.
  const windows = command.startsWith(WINDOWS_PREFIX);
  const script = windows
    ? Buffer.from(command.slice(WINDOWS_PREFIX.length), "base64").toString(
        "utf16le"
      )
    : command;
  if (!script.endsWith(NATIVE_MARKER)) {
    return false;
  }
  const paths = script.slice(0, -NATIVE_MARKER.length);
  return (windows ? WINDOWS_PATHS : POSIX_PATHS).test(paths);
});

function managedHandler(tool: ToolId, invocation: string[]): HookHandler {
  if (tool === "claude-code") {
    return {
      args: invocation,
      command: process.execPath,
      timeout: 2,
      type: "command",
    };
  }
  if (tool === "trae") {
    return {
      command:
        process.platform === "win32"
          ? windowsPowerShellCommand(process.execPath, invocation)
          : [process.execPath, ...invocation].map(quotePosix).join(" "),
      timeout: 20,
      type: "command",
    };
  }
  return {
    command: [process.execPath, ...invocation].map(quotePosix).join(" "),
    // Codex may launch commandWindows through cmd.exe or PowerShell.
    // An explicitly encoded PowerShell command avoids ambiguous nested
    // quoting when Node or the adapter path contains spaces/metacharacters.
    commandWindows: windowsPowerShellCommand(process.execPath, invocation),
    timeout: 20,
    type: "command",
  };
}

async function loadConfig(
  path: string,
  writeTool?: ToolId
): Promise<ToolConfig> {
  try {
    const value: unknown =
      writeTool === "antigravity"
        ? AntigravityHooks.parseForWrite(await readFile(path))
        : JSON.parse(await readFile(path, "utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("CONFIG_PARSE_FAILED");
    }
    return value as ToolConfig;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return {};
    }
    if (error instanceof AntigravityConfigError) {
      throw error;
    }
    throw new Error("CONFIG_PARSE_FAILED", { cause: error });
  }
}

function withoutManaged(config: ToolConfig) {
  const hooks: Record<string, HookGroup[]> = {};
  for (const [event, groups] of Object.entries(config.hooks ?? {})) {
    const kept = groups
      .map((group) => ({
        ...group,
        hooks: group.hooks.filter((handler) => !isManaged(handler)),
      }))
      .filter((group) => group.hooks.length > 0);
    if (kept.length > 0) {
      hooks[event] = kept;
    }
  }
  return { ...config, hooks };
}

function withManaged(config: ToolConfig, tool: ToolId, cliScript: string) {
  if (tool === "antigravity") {
    return antigravityHooks.install(config, antigravityCommand(cliScript));
  }
  if (tool === "trae" && config.version !== undefined && config.version !== 1) {
    throw new Error("CONFIG_PARSE_FAILED");
  }
  const clean = withoutManaged(config);
  const hooks = { ...(clean.hooks ?? {}) };
  for (const item of EVENTS[tool]) {
    const invocation = [cliScript, "hook", tool, ...MANAGED_ARGS];
    const handler = managedHandler(tool, invocation);
    hooks[item.event] = [
      ...(hooks[item.event] ?? []),
      {
        hooks: [handler],
        ...(item.matcher ? { matcher: item.matcher } : {}),
      },
    ];
  }
  return { ...clean, ...(tool === "trae" ? { version: 1 } : {}), hooks };
}

// File system errors include absolute paths. Only this integration exposes
// stage-specific public errors. Preserve the other tools' error contracts.
async function configFileOperation<T>(
  tool: ToolId,
  code: AntigravityConfigError["code"],
  operation: () => Promise<T>
) {
  try {
    return await operation();
  } catch (error) {
    if (tool === "antigravity") {
      throw new AntigravityConfigError(code);
    }
    throw error;
  }
}

async function persist(
  tool: ToolId,
  path: string,
  current: unknown,
  next: unknown
) {
  if (isDeepStrictEqual(current, next)) {
    return;
  }
  const save = <T>(operation: () => Promise<T>) =>
    configFileOperation(tool, "ANTIGRAVITY_CONFIG_WRITE_FAILED", operation);
  await save(() => mkdir(dirname(path), { mode: 0o700, recursive: true }));
  const id = randomUUID();
  const temporary = `${path}.${id}.tmp`;
  const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  });
  if (info && !info.isFile()) {
    throw new Error("CONFIG_NOT_REGULAR_FILE");
  }
  if (info) {
    await configFileOperation(tool, "ANTIGRAVITY_BACKUP_FAILED", async () => {
      const backupDir = join(aiLightHome(), "backups", basename(dirname(path)));
      await mkdir(backupDir, { mode: 0o700, recursive: true });
      const backup = join(backupDir, `${Date.now()}-${id}-${basename(path)}`);
      await writeFile(backup, await readFile(path), {
        flag: "wx",
        mode: 0o600,
      });
    });
  }
  const content = `${JSON.stringify(next, null, 2)}\n`;
  let ownsTemporary = false;
  try {
    if (tool === "antigravity") {
      // Acquire ownership before writing. A collision never entitles us to
      // remove another file, while even a partial write needs cleanup.
      const file = await save(() => open(temporary, "wx", 0o600));
      ownsTemporary = true;
      await save(async () => {
        try {
          await file.writeFile(content);
        } finally {
          await file.close();
        }
      });
    } else {
      await writeFile(temporary, content, { flag: "wx", mode: 0o600 });
    }
    if (!isDeepStrictEqual(current, await loadConfig(path, tool))) {
      throw new Error("CONFIG_CHANGED");
    }
    await save(() => rename(temporary, path));
    ownsTemporary = false;
  } finally {
    if (tool !== "antigravity") {
      await rm(temporary, { force: true });
    } else if (ownsTemporary) {
      // Only a pre-commit failure gets here. Keep its original public error.
      try {
        await rm(temporary, { force: true });
      } catch {
        // An inaccessible directory may leave our private temporary file behind.
      }
    }
  }
}

export async function detect(tool: ToolId, cliScript?: string) {
  const paths = await configPaths(tool);
  const configs = await Promise.all(paths.map((path) => loadConfig(path)));
  if (tool === "antigravity") {
    return {
      ...antigravityHooks.detect(
        configs[0] ?? {},
        cliScript ? antigravityCommand(cliScript) : undefined
      ),
      path: paths[0],
      paths,
    };
  }
  const managedCount = configs.reduce(
    (total, config) =>
      total +
      Object.values(config.hooks ?? {})
        .flat()
        .flatMap((group) => group.hooks)
        .filter(isManaged).length,
    0
  );
  return {
    connected: managedCount === EVENTS[tool].length * paths.length,
    managedCount,
    path: paths[0],
    paths,
  };
}

export async function install(
  tool: ToolId,
  cliScript: string,
  dryRun: boolean
) {
  const paths = await configPaths(tool);
  const current = await Promise.all(
    paths.map((path) => loadConfig(path, tool))
  );
  const next = current.map((config) => withManaged(config, tool, cliScript));
  if (!dryRun) {
    for (const [index, path] of paths.entries()) {
      await persist(tool, path, current[index], next[index]);
    }
  }
  return {
    changed: !isDeepStrictEqual(current, next),
    path: paths[0],
    paths,
  };
}

export async function uninstall(tool: ToolId, dryRun: boolean) {
  const paths = await configPaths(tool);
  const current = await Promise.all(
    paths.map((path) => loadConfig(path, tool))
  );
  const next = current.map((config) =>
    tool === "antigravity"
      ? antigravityHooks.uninstall(config)
      : withoutManaged(config)
  );
  if (!dryRun) {
    for (const [index, path] of paths.entries()) {
      await persist(tool, path, current[index], next[index]);
    }
  }
  return {
    changed: !isDeepStrictEqual(current, next),
    path: paths[0],
    paths,
  };
}
