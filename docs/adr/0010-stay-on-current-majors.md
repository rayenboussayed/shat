# ADR-0010: stay on current dependency majors, roll up patches only

## Status

- **Decision:** ACCEPTED
- **Date:** 2026-12-04
- **Owner:** repository maintainer (decision recorded from the S1 compatibility spike and the S6 patch rollup)
- **Revisit trigger:** any one of: NestJS v13 reaches stable; Fastify v6
  reaches stable **and** the `@fastify/*` plugins used here publish
  v6-compatible majors; drizzle-orm/drizzle-kit v1 reaches GA; TypeScript 7
  reaches stable. Re-run the S1 compatibility spike before changing anything.

## Context

The user mandated a full-latest upgrade track with legacy modernization (S1).
The S1 spike checked every major line against the registry (`npm view`) and
found that every major in use is already the latest stable major: there is no
newer stable major on any track. The only safe movement is a patch/minor
rollup inside the current majors (S6, commit `314a8a3`).

## Options considered

1. Upgrade to the newest major lines (NestJS v13, Fastify v6, rxjs v9,
   drizzle v1 RC, TS 7, eslint v11, vitest v6) — why: satisfies "latest" literally.
2. Stay on the current majors and roll up patches/minors only — why: every
   candidate "latest" is unreleased, pre-release, or nonexistent as stable.
3. Upgrade core only (e.g. Fastify v6 core while plugins stay v5) — why:
   partial progress without waiting for the ecosystem.

## Decision

Option 2. Stay on the current majors; apply the S1-approved patch rollup
only. Option 1 is impossible (no stable targets exist) and option 3 strands
the plugin ecosystem.

GO / NO-GO (source: `.agent-swarm/research/S1-matrix.md`):

| Package | Verdict | Reason |
|---|---|---|
| `@nestjs/*` 12.6.0 → 12.6.3, `@fastify/helmet` 13.2.0 → 13.2.1 | GO (S6) | Low risk; no API change |
| react/react-dom 19.3.0 → 19.3.1, vite 8.3.8 → 8.4.1, `@vitejs/plugin-react` 6.3.0 → 6.3.1, expo 58.0.26 → 58.1.1 | GO (S6) | Patch-only; native rebuild via local pipeline |
| vitest + `@vitest/coverage-v8` 5.1.1 → 5.1.2, knip 6.47.0 → 6.51.1 | GO (S6) | Paired move; v6 line, Node floor satisfied |
| NestJS v13 | NO-GO | Unreleased; no migration to plan |
| Fastify v6 | NO-GO | alpha.6 only; no v6-compatible `@fastify/*` plugin majors |
| rxjs v9 | NO-GO | Beta only; incompatible with Nest 12 |
| drizzle-orm/kit v1 RC | NO-GO | Breaking API + history conversion, zero benefit (no RQB/relations in repo) |
| TS 7.x, eslint v11, vitest v6+, StyleX 1.0, openapi-fetch v1, openapi-typescript v8 | NO-GO | Do not exist as stable; TS 7 is a Go port with hard errors for deprecated config |

## Consequences

Positive: no migration churn, no stranded plugins, no breaking API rewrites;
the tree stays green on a minimal, reviewable diff.

Negative: the repo knowingly lags pre-release lines; a future revisit must
re-run the full spike rather than bumping blindly.

Accepted process rules from incidents on this track: a single vitest version
tree-wide (mixed runners crashed suite collection — the mixed-runner
incident), so vitest and `@vitest/coverage-v8` move as a lockstep pair, as do
drizzle-orm/drizzle-kit and the openapi-fetch/openapi-typescript output shape.
The `npm audit` gate stays red on 3 moderate minimatch findings via
`@expo/fingerprint` (user-approved exception; the only fix is a breaking
`npm audit fix --force` expo downgrade to 52).

## Evidence and sources

- `.agent-swarm/research/S1-matrix.md` (registry-verified verdicts + doc URLs:
  nestjs.com, fastify.dev, react 19.3.1 release notes, vite changelog, expo
  SDK 58 changelog, vitest.dev migration, knip.dev blog).
- S6 rollup commit `314a8a3`; stack pins in `.agent-swarm/CONVENTIONS.md`.
- Baseline: `.agent-swarm/BASELINE.md` (`npm audit --omit=dev` FAIL, 3
  moderate, pre-existing, no safe fix).
