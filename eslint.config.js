import stylex from "@stylexjs/eslint-plugin";
import tseslint from "typescript-eslint";

export default tseslint.config(
  tseslint.configs.recommended,
  tseslint.configs.stylistic,
  {
    // StyleX correctness rules for the web app (the only StyleX consumer).
    // valid-styles catches styles the compiler cannot statically analyze;
    // valid-shorthands rejects multivalue shorthands StyleX cannot split.
    // sort-keys stays off: ordering is cosmetic and the frozen files
    // (CONVENTIONS.md) predate it.
    // Frozen createElement files (CONVENTIONS.md) are excluded until each
    // one migrates: they carry pre-rule style shapes the compiler accepts
    // but valid-styles rejects, and the freeze says leave them alone.
    files: ["apps/web/src/**/*.{ts,tsx}", "apps/web/tests/**/*.{ts,tsx}"],
    ignores: [
      "apps/web/src/main.tsx",
      "apps/web/src/routes/__root.tsx",
      "apps/web/src/routes/index.tsx",
      "apps/web/src/routes/conversations.tsx",
      "apps/web/src/components/ConversationList.tsx",
      "apps/web/src/components/MailboxPoll.tsx",
      "apps/web/src/components/MessageComposer.tsx",
    ],
    plugins: {
      "@stylexjs": stylex,
    },
    rules: {
      "@stylexjs/valid-styles": "error",
      "@stylexjs/valid-shorthands": "error",
    },
  },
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
