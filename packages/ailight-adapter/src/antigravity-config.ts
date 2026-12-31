import { isDeepStrictEqual } from "node:util";

const FILE_ERROR_MESSAGES = {
  ANTIGRAVITY_CONFIG_UNSAFE_TO_REWRITE:
    "无法无损保留现有 Antigravity 配置，已取消操作，原文件未更改。请检查文件编码、重复键及数值精度。",
  ANTIGRAVITY_BACKUP_FAILED:
    "无法备份 Antigravity 配置，原配置未更改。请检查备份目录是否被文件占用或缺少写入权限后重试。",
  ANTIGRAVITY_CONFIG_WRITE_FAILED:
    "未能保存 Antigravity 配置。请检查当前配置和写入权限，必要时从备份恢复。",
};

export class AntigravityConfigError extends Error {
  readonly code: keyof typeof FILE_ERROR_MESSAGES;

  constructor(code: keyof typeof FILE_ERROR_MESSAGES) {
    super(FILE_ERROR_MESSAGES[code]);
    this.code = code;
  }
}

type ObjectValue = Record<string, unknown>;
type IsManaged = (command: string) => boolean;
// Applied only after strict JSON parsing. A complete quoted token includes all
// escaped quotes, backslashes and Unicode escapes. The other tokens are whitespace.
const STRINGS_OR_WHITESPACE = /"(?:[^"\\]|\\.)*"|[ \r\n\t]+/g;
const NAME = "ai-light";
const EVENTS = ["PreInvocation", "PreToolUse", "PostToolUse", "Stop"];

function object(value: unknown): value is ObjectValue {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isToolEvent(event: string) {
  return event === "PreToolUse" || event === "PostToolUse";
}

/** Native Antigravity uses named definitions, not a shared top-level hooks map. */
export class AntigravityHooks {
  private readonly isManaged: IsManaged;

  constructor(isManaged: IsManaged) {
    this.isManaged = isManaged;
  }

  // Node 20 cannot provide the original numeric spelling to a JSON reviver.
  // Compare the original stream with a serialization, normalizing only layout
  // and string escapes. A duplicate property or rounded number cannot disappear
  // unnoticed. Reject ambiguous rewrites before creating backups or directories.
  static parseForWrite(bytes: Buffer): unknown {
    const text = bytes.toString("utf8");
    if (!Buffer.from(text, "utf8").equals(bytes)) {
      throw new AntigravityConfigError("ANTIGRAVITY_CONFIG_UNSAFE_TO_REWRITE");
    }
    const parsed = JSON.parse(text) as unknown;
    const normalized = text.replace(STRINGS_OR_WHITESPACE, (token) =>
      token.startsWith('"') ? JSON.stringify(JSON.parse(token)) : ""
    );
    const serialized = JSON.stringify(parsed, (_key, value: unknown) => {
      if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
        throw new AntigravityConfigError(
          "ANTIGRAVITY_CONFIG_UNSAFE_TO_REWRITE"
        );
      }
      return value;
    });
    if (serialized !== normalized) {
      throw new AntigravityConfigError("ANTIGRAVITY_CONFIG_UNSAFE_TO_REWRITE");
    }
    return parsed;
  }

  private owns(handler: unknown): boolean {
    return (
      object(handler) &&
      (handler.type === undefined || handler.type === "command") &&
      typeof handler.command === "string" &&
      this.isManaged(handler.command)
    );
  }

  private entry(event: string, command: string) {
    const handler = { command, timeout: 2, type: "command" };
    return isToolEvent(event)
      ? { hooks: [handler], matcher: "ask_question" }
      : handler;
  }

  private partition(event: string, entries: unknown[]) {
    const ours: unknown[] = [];
    const others: unknown[] = [];
    for (const entry of entries) {
      if (isToolEvent(event) && object(entry) && Array.isArray(entry.hooks)) {
        const hooks = entry.hooks.filter((item) => !this.owns(item));
        for (const handler of entry.hooks.filter((item) => this.owns(item))) {
          ours.push({ ...entry, hooks: [handler] });
        }
        if (hooks.length || entry.hooks.length === 0) {
          others.push({ ...entry, hooks });
        }
      } else if (!isToolEvent(event) && this.owns(entry)) {
        ours.push(entry);
      } else {
        others.push(entry);
      }
    }

    return { ours, others };
  }

  // Strip only our handlers. A user may have added hooks even inside our matcher.
  private inspect(config: ObjectValue, command?: string) {
    const original = config[NAME];
    const kept = object(original) ? { ...original } : {};
    let managedCount = 0;
    let complete = true;
    for (const event of EVENTS) {
      const entries = kept[event];
      if (!Array.isArray(entries)) {
        complete = false;
        continue;
      }
      const { ours, others } = this.partition(event, entries);
      managedCount += ours.length;
      if (
        ours.length !== 1 ||
        (command && !isDeepStrictEqual(ours[0], this.entry(event, command)))
      ) {
        complete = false;
      }
      if (others.length || entries.length === 0) {
        kept[event] = others;
      } else {
        Reflect.deleteProperty(kept, event);
      }
    }
    const disabled = kept.enabled === false;
    return { complete, disabled, kept, managedCount };
  }

  detect(config: ObjectValue, command?: string) {
    const { complete, disabled, managedCount } = this.inspect(config, command);
    return {
      connected: complete && !disabled,
      managedCount,
      ...(managedCount > 0 && disabled ? { reason: "disabled" } : {}),
    };
  }

  install(config: ObjectValue, command: string) {
    const { kept, managedCount, complete } = this.inspect(config, command);
    if (complete) {
      return config;
    }
    if (Object.hasOwn(config, NAME) && !managedCount) {
      throw new Error("ANTIGRAVITY_NAME_CONFLICT");
    }
    for (const event of EVENTS) {
      const existing = kept[event];
      if (existing !== undefined && !Array.isArray(existing)) {
        throw new Error("CONFIG_PARSE_FAILED");
      }
      kept[event] = [...(existing ?? []), this.entry(event, command)];
    }
    return { ...config, [NAME]: kept };
  }

  uninstall(config: ObjectValue) {
    const { kept, managedCount } = this.inspect(config);
    if (!managedCount) {
      return config;
    }
    const next = { ...config };
    if (Object.keys(kept).some((key) => key !== "enabled")) {
      next[NAME] = kept;
    } else {
      Reflect.deleteProperty(next, NAME);
    }
    return next;
  }
}
