# ADR-0011: Refactor gates for migrations, prekey directory, perf policy, and expo-updates

## Status

- **Decision:** ACCEPTED
- **Date:** 2026-12-10
- **Owner:** project maintainer
- **Revisit trigger:** a deployment that applied `0001_initial_shat.sql`
  outside drizzle-kit surfaces a journal mismatch, a client needs
  restricted prekey directory access, or expo-updates gets enabled

## Context

The whole-repo refactor programme needs four decisions settled before the
dependent subtasks start. The migration folder held one SQL file with no
drizzle meta journal, so `drizzle-kit generate` treated history as empty
and produced a fresh `0000` migration. `getSignedPrekey` authenticates the
caller and checks the target device is active, with no same-user check,
unlike the one-time prekey claim. Performance baselines are pinned to one
runner and the `hash-256` baseline carries 17% relative standard error,
above the 5% regression gate width. `expo-updates` is installed while
`app.json` sets `updates.enabled: false` and knip ignores the dependency.

## Options considered

1. Hand-write all future migrations and skip the journal. generate stays
   broken and every schema change needs manual snapshot upkeep.
2. Reconstruct the journal from a generated snapshot retagged to the
   existing `0001_initial_shat`. generate and migrate then work from the
   real baseline.
3. Restrict `getSignedPrekey` to the same user. Directory lookup breaks:
   a client cannot fetch another device's public prekey bundle to start a
   conversation.
4. Keep cross-device prekey fetch for authenticated callers with an
   active target, and document it as public-directory behaviour.
5. Enable `expo-updates` now. No update server, channel, or runtime
   verification exists in this environment.
6. Remove `expo-updates` until an update strategy exists. One less
   dependency in the mobile tree, config section stays inert.

## Decision

Reconstruct the journal (option 2). Keep authenticated cross-device
signed-prekey fetch and document it (option 4). Perf policy: benches with
committed baselines keep the 0.95 throughput floor, `mailbox-tx` stays
measurement-only, and any miss must repeat under an A/A control run on an
unchanged tree before it counts as a regression. Remove `expo-updates`
(option 6) in the mobile rollup subtask.

## Consequences

Positive: `drizzle-kit generate` and `migrate` work from the true
baseline, verified by a no-op generate and a scratch-database migrate
creating all 14 tables. The prekey directory keeps working for future
clients. Perf misses get judged against measured noise instead of a
single run. Negative: existing databases that applied 0001 manually have
no `__drizzle_migrations` row for it, so a first `db:migrate` against
such a database needs operator care (the runbook already requires a
pre-deploy `pg_dump`). Removing `expo-updates` means re-adding it later
is a deliberate change.

## Evidence and sources

- `apps/backend/drizzle/0001_initial_shat.sql` present alone before this
  decision; `drizzle-kit generate` produced `0000_fearless_winter_soldier`
  plus `meta/` from the empty-history reading.
- After retagging the snapshot and journal to `0001_initial_shat`,
  generate reports no schema changes and migrate on an empty scratch
  database applies 0001 (14 tables listed).
- `apps/backend/src/identity/prekey.service.ts` `getSignedPrekey` (auth
  plus active target, no same-user check) against the claim path
  same-user check in the same file.
- `apps/backend/test/perf/baselines/hash-256.json` relative standard
  error, and the 0.95 floor in `apps/backend/test/perf/regression-bench.ts`.
- `apps/mobile/app.json` `updates.enabled: false`, `knip.json` ignoring
  `expo-updates`, no imports of the package under `apps/mobile/src`.
