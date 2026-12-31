import { defineConfig } from "vite";
import { version } from "./package.json";

// A standalone ESM keeps Hook commands independent of npm, PATH and AppImage mounts.
export default defineConfig({
  build: {
    copyPublicDir: false,
    outDir: "packages/ailight-adapter/dist/desktop",
    rolldownOptions: { output: { entryFileNames: "cli.mjs" } },
    ssr: "packages/ailight-adapter/src/cli.ts",
    target: "es2022",
  },
  define: { __AILIGHT_ADAPTER_VERSION__: JSON.stringify(version) },
  ssr: { noExternal: true, target: "node" },
});
