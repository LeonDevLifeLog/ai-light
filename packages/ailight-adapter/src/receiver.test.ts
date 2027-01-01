import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const candidate = "3196846b0571f412b59dfc684425d09186c8b226";
const repository = "LeonDevLifeLog/ai-light";
const probe = "codex/npm-adapter-0.1.8-receiver";

// This test lives only on the temporary verification branch. Fail closed on CI.
test("npm adapter → official AI-Light 0.7.0 Linux receiver", {
  skip: process.env.GITHUB_ACTIONS !== "true" && "requires isolated hosted CI",
}, () => {
  assert.equal(process.env.GITHUB_REPOSITORY, repository);
  assert.equal(process.env.GITHUB_EVENT_NAME, "pull_request");
  assert.equal(process.env.GITHUB_JOB, "adapter-checks");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(process.platform, "linux");
  assert.equal(process.arch, "x64");
  const { pull_request: pr } = JSON.parse(
    readFileSync(process.env.GITHUB_EVENT_PATH ?? "", "utf8")
  );
  assert.equal(pr.draft, true);
  assert.equal(pr.head.repo.full_name, repository);
  assert.equal(pr.base.repo.full_name, repository);
  assert.equal(pr.head.ref, probe);
  assert.equal(pr.base.ref, "codex/npm-adapter-0.1.8-guide");
  assert.equal(pr.base.sha, candidate);
  const script = fileURLToPath(
    new URL("../tests/receiver/run.py", import.meta.url)
  );
  execFileSync("python3", ["-B", script, candidate, pr.head.sha], {
    env: { PATH: process.env.PATH },
    stdio: "inherit",
    timeout: 480_000,
  });
});
