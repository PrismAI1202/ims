import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: { fileParallelism: false, testTimeout: 20000, setupFiles: ["./vitest.setup.ts"] },
});
