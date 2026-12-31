// Test preloader for the isolated CLI process only. Permission bits alone are
// unreliable on Windows and under privileged CI users.
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { sep } from "node:path";

const stage = process.env.AILIGHT_TEST_FAULT;
const operation = {
  backup: "writeFile",
  cleanup: "rm",
  directory: "mkdir",
  replace: "rename",
  temporary: "writeFile",
}[stage];

const original = fs[operation];
fs[operation] = (path, ...args) => {
  const backup = path.includes(`${sep}backups${sep}`);
  if ((stage === "backup") === backup) {
    throw new Error(
      String.raw`EACCES C:\Users\PRIVATE_USER\PRIVATE_CONFIG ${path}`
    );
  }
  return original(path, ...args);
};
syncBuiltinESMExports();
