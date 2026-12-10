import tseslint from "typescript-eslint";

export default tseslint.config(
  tseslint.configs.recommended,
  tseslint.configs.stylistic,
  {
    ignores: [
      "**/node_modules/",
      "**/dist/",
      "**/coverage/",
      "**/.agent-swarm/**",
      "**/api.d.ts",
      "**/routeTree.gen.ts",
    ],
  },
  {
    // S5a: JSX for new files only. Existing createElement call sites stay
    // (each carries a file-level freeze comment; CONVENTIONS.md lists the
    // frozen files). One Identifier selector covers every import and
    // call shape: bare calls, React.createElement, namespace members, and
    // aliased imports all contain the createElement identifier. Mobile is
    // out of scope: its src has no createElement usage.
    files: [
      "apps/web/src/**/*.{ts,tsx}",
      "apps/web/tests/**/*.{ts,tsx}",
      "apps/dashboard/src/**/*.{ts,tsx}",
      "apps/dashboard/tests/**/*.{ts,tsx}",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: 'Identifier[name="createElement"]',
          message:
            "Use JSX instead of createElement in new files (S5a freeze: existing call sites stay).",
        },
      ],
    },
  },
);
