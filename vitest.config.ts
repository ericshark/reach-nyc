import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "engine",
          environment: "node",
          include: ["packages/engine/test/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "pipeline",
          environment: "node",
          include: ["packages/pipeline/test/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "web",
          environment: "node",
          include: ["apps/web/src/**/*.test.ts"],
        },
      },
    ],
  },
});
