import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // passWithNoTests stays at the default false: a run whose globs match
    // nothing must fail. Vitest treats it as a global-only option, so it
    // cannot be relaxed for unit-components alone; package-scoped runs
    // (for example packages/database) still match their unit specs.
    coverage: {
      // Regression gates only: set just below the verified no-DATABASE_URL
      // totals (lines 80.94, functions 86.7, branches 68.13, statements
      // 80.86 — measured 2026-12-04 via `npm run test-cov`), so a green
      // tree stays green in every environment. Runs with a real database
      // score higher; never raise these gates without a verified full run.
      thresholds: {
        lines: 78,
        functions: 84,
        branches: 65,
        statements: 78,
      },
    },
    projects: [
      {
        test: {
          name: "unit",
          environment: "node",
          include: [
            "apps/**/src/**/*.unit.test.ts",
            "apps/**/tests/unit/**/*.test.ts",
            "packages/**/src/**/*.unit.test.ts",
            "packages/**/tests/unit/**/*.test.ts",
          ],
        },
      },
      {
        test: {
          name: "unit-components",
          environment: "jsdom",
          include: [
            "apps/**/src/**/*.unit.test.tsx",
            "apps/**/tests/unit/**/*.test.tsx",
            "packages/**/src/**/*.unit.test.tsx",
            "packages/**/tests/unit/**/*.test.tsx",
          ],
          exclude: [
            "apps/web/**",
            "**/node_modules/**",
            "**/dist/**",
          ],
        },
      },
      // NOTE: apps/web *.tsx specs stay in the workspace suite
      // (apps/web/vitest.config.ts, see S5). They need the web Vite
      // pipeline (StyleX compiler, router plugin), which the root
      // config deliberately does not replicate.
      {
        test: {
          name: "integration",
          include: ["apps/**/tests/integration/**/*.test.{ts,tsx}", "packages/**/tests/integration/**/*.test.{ts,tsx}"],
        },
      },
      {
        test: {
          name: "e2e",
          include: ["apps/**/tests/e2e/**/*.test.{ts,tsx}", "packages/**/tests/e2e/**/*.test.{ts,tsx}"],
        },
      },
      {
        test: {
          name: "mem",
          include: [
            "apps/**/src/**/*.mem.test.{ts,tsx}",
            "apps/**/test/mem/**/*.test.{ts,tsx}",
            "packages/**/src/**/*.mem.test.{ts,tsx}",
            "packages/**/test/mem/**/*.test.{ts,tsx}",
          ],
        },
      },
    ],
  },
});
