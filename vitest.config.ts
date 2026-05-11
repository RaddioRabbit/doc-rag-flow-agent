import { defineConfig } from "vitest/config"
import tsconfigPaths from "vite-tsconfig-paths"

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    // Scope vitest to the new LangChain layer; legacy tests under lib/api,
    // lib/chat, lib/reranking still use node:test and are run via `npm run test:legacy`.
    include: ["lib/langchain/**/*.test.ts"],
    environment: "node",
    globals: false,
    setupFiles: ["./vitest.setup.ts"],
    coverage: {
      provider: "v8",
      include: ["lib/langchain/**/*.ts"],
      exclude: ["lib/langchain/**/*.test.ts"],
      reporter: ["text", "html"],
    },
  },
})
