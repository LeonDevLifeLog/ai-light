import { createHash } from "node:crypto";
import type { NormalizedEvent } from "./adapters.js";

type Input = Record<string, unknown>;
type State = NormalizedEvent["state"];

const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** Only the native hooks.json protocol. Portable plugin and Gemini CLI events differ. */
class AntigravityAdapter {
  translate(input: Input): NormalizedEvent[] {
    const { conversationId, rootConversationId, hookEventName } = input;
    if (
      typeof conversationId !== "string" ||
      !SESSION_ID.test(conversationId) ||
      (rootConversationId !== undefined &&
        rootConversationId !== conversationId) ||
      input.agent_id ||
      input.agentId ||
      input.parentConversationId
    ) {
      return [];
    }
    const state = this.state(input);
    if (!state) {
      return [];
    }
    // No transcript, paths, tool arguments, response, error text or raw conversation ID.
    return [
      {
        meta: {
          hookEvent: hookEventName,
          sessionPolicy: this.sessionPolicy(input),
        },
        session: createHash("sha256").update(conversationId).digest("hex"),
        source: "antigravity",
        state,
        timestamp: Date.now(),
      },
    ];
  }

  private sessionPolicy({ hookEventName, invocationNum }: Input) {
    if (hookEventName !== "PreInvocation") {
      return "current";
    }
    // Only a numeric first invocation may take over another conversation.
    // Missing or malformed numbers may still resume the owner or an idle app.
    return invocationNum === 0 ? "claim" : "resume";
  }

  private state(input: Input): State | undefined {
    const { hookEventName, toolCall } = input;
    switch (hookEventName) {
      case "PreInvocation":
        return "WORKING";
      case "PreToolUse":
      case "PostToolUse":
        if (
          toolCall &&
          typeof toolCall === "object" &&
          "name" in toolCall &&
          toolCall.name === "ask_question"
        ) {
          return hookEventName === "PreToolUse" ? "WAITING" : "WORKING";
        }
        return undefined;
      case "Stop":
        return this.stop(input);
      default:
        return undefined;
    }
  }

  private stop({
    terminationReason,
    fullyIdle,
    error,
  }: Input): State | undefined {
    if (
      typeof fullyIdle !== "boolean" ||
      (error !== undefined && typeof error !== "string")
    ) {
      return undefined;
    }
    switch (terminationReason) {
      case "USER_CANCELED":
        return fullyIdle ? "IDLE" : "WORKING";
      case "ERROR":
      case "MAX_INVOCATIONS":
      case "MAX_FORCED_INVOCATIONS":
      case "MAX_TOKEN_BUDGET_EXCEEDED":
        return "ERROR";
      case "NO_TOOL_CALL":
        if (error) {
          return "ERROR";
        }
        return fullyIdle ? "SUCCESS" : "WORKING";
      default:
        // A custom hook, terminal step or injected response need not mean success.
        return undefined;
    }
  }
}

export const antigravity = new AntigravityAdapter();
