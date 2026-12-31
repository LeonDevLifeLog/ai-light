// Test preloader for the isolated CLI process only. Permission bits alone are
// unreliable on Windows and under privileged CI users.
import { writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join, sep } from "node:path";

function denied(path) {
  throw new Error(
    String.raw`EACCES C:\Users\PRIVATE_USER\PRIVATE_CONFIG ${path}`
  );
}

function failOperation(stage) {
  const operation = {
    backup: "writeFile",
    cleanup: "rm",
    directory: "mkdir",
    replace: "rename",
  }[stage];
  const original = fs[operation];
  fs[operation] = (path, ...args) => {
    const backup = path.includes(`${sep}backups${sep}`);
    if ((stage === "backup") === backup) {
      if (stage === "cleanup") {
        writeFileSync(
          join(process.env.AILIGHT_HOME, "cleanup-attempted"),
          "yes"
        );
      }
      denied(path);
    }
    return original(path, ...args);
  };
}

function simulateConfigChange() {
  // The initial read and the backup see the original. The final recheck sees
  // another writer's edit; this error must survive a second failure in rm.
  const read = fs.readFile;
  let reads = 0;
  fs.readFile = (path, ...args) => {
    if (path.endsWith("hooks.json") && ++reads === 3) {
      return Promise.resolve(Buffer.from("{}"));
    }
    return read(path, ...args);
  };
}

function failTemporary(stage) {
  const open = fs.open;
  fs.open = async (path, ...args) => {
    if (stage === "collision") {
      await fs.writeFile(path, "foreign", { flag: "wx" });
    }
    const handle = await open(path, ...args);
    handle.writeFile = async () => {
      await handle.write("partial");
      denied(path);
    };
    return handle;
  };
}

for (const stage of process.env.AILIGHT_TEST_FAULT.split("+")) {
  if (stage === "changed") {
    simulateConfigChange();
  } else if (stage === "temporary" || stage === "collision") {
    failTemporary(stage);
  } else {
    failOperation(stage);
  }
}
syncBuiltinESMExports();
