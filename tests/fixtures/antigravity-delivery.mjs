// Preload in one isolated Hook process. Drive only fetch and its 300 ms
// deadline. Record the order of observable events without payloads or paths.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const scenario = process.env.AILIGHT_TEST_DELIVERY;
const trace = [];
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = (...args) => {
  trace.push("stdout");
  return write(...args);
};
process.on("exit", () => {
  trace.push("exit");
  writeFileSync(
    join(process.env.AILIGHT_HOME, "trace.json"),
    JSON.stringify(trace)
  );
});

const schedule = globalThis.setTimeout;
const cancel = globalThis.clearTimeout;
const deadline = {
  advance(ms) {
    this.remaining -= ms;
    if (this.remaining <= 0 && this.expire) {
      trace.push("deadline-300");
      const expire = this.expire;
      this.expire = undefined;
      expire();
    }
  },
};
globalThis.setTimeout = (callback, delay, ...args) => {
  if (delay !== 300) {
    return schedule(callback, delay, ...args);
  }
  trace.push("armed-300");
  deadline.remaining = delay;
  deadline.expire = callback;
  return deadline;
};
globalThis.clearTimeout = (handle) => {
  if (handle === deadline) {
    trace.push("cleared");
    deadline.expire = undefined;
  } else {
    cancel(handle);
  }
};

function drive(resolve, reject) {
  // Any unawaited send would have let the CLI finish its microtasks already.
  deadline.advance(299);
  trace.push("pending-299");
  if (scenario === "timeout" || scenario === "late") {
    deadline.advance(1);
    if (scenario === "late") {
      setImmediate(() => {
        deadline.advance(1);
        trace.push("server-sent-late");
        resolve({ ok: true });
      });
    }
    return;
  }
  if (scenario === "disconnect") {
    trace.push("connection-error");
    reject(new Error("connection failed"));
    return;
  }
  trace.push("server-sent");
  setImmediate(() => {
    if (scenario === "redirect") {
      trace.push("redirect-rejected");
      reject(new TypeError("redirect"));
    } else {
      trace.push("client-received");
      resolve({ ok: true });
    }
  });
}

globalThis.fetch = (_url, { redirect, signal }) => {
  trace.push(redirect === "error" ? "request" : "unsafe-redirect-policy");
  return new Promise((resolve, reject) => {
    signal.addEventListener(
      "abort",
      () => {
        trace.push("client-aborted");
        reject(signal.reason);
      },
      { once: true }
    );
    setImmediate(drive, resolve, reject);
  });
};
