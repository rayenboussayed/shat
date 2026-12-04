import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

/**
 * Local Vitest configuration for the web app. The root configuration covers
 * .ts specs and dashboard/mobile/packages .tsx specs; this one keeps the web
 * .tsx component tests with a jsdom environment while reusing the web Vite
 * transform pipeline (StyleX compiler, router plugin).
 */
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: "jsdom",
      include: ["tests/unit/**/*.test.ts", "tests/unit/**/*.test.tsx", "src/**/*.unit.test.ts", "src/**/*.unit.test.tsx"],
      globals: false,
    },
  }),
);
