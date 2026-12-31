import { isDeepStrictEqual } from "node:util";

type ObjectValue = Record<string, unknown>;
type IsManaged = (command: string) => boolean;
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
