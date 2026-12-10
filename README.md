# SHAT

Privacy-focused communication platform targeting end-to-end encrypted
one-to-one messaging, app-to-app voice and video calls, encrypted file
transfer, and two deliberately separate transport modes (Local and Online)
behind one security layer. Specification: v1.0-draft (§0–§23). This repository
implements the server, web and dashboard surfaces and the mobile skeleton.
Transport is ciphertext-only scaffolding; **E2EE is not implemented** — ADR
0006 defines an interface-only crypto facade with no algorithm chosen or
certified. Peer-to-peer and native capabilities are scaffolded but **not**
verified here (see "Unverified" below).

## Status

Build phase P0–P13 complete; P14 adds hardened CI and final documentation.
See `CHANGELOG.md` for one entry per subtask. All quality gates (`npm run check`,
`npm run test-cov`, `npm run build`, Compose config validation) exit 0 locally.
`npm audit --omit=dev` is red with three moderate upstream `expo` advisories
(the minimatch transitive dependency of `@expo/fingerprint`), accepted by the
user with no override added; clearing them requires `npm audit fix --force`,
which downgrades `expo` to 52.0.49 and is a breaking change. A non-forced
`npm audit fix` did change the lockfile (cross-spawn, engine.io and ws patch
bumps) and reduced the previously reported ws/node-forge/minimatch findings;
the project already pins undici 8.13.1 and brace-expansion 5.0.13. The backend
runtime now uses `node:26.13.1-alpine3.24` with npm removed from the final
image (build-time only), so npm-bundled advisories no longer ship. Trivy
0.76.2 scans after the Alpine switch report 0 HIGH and 0 CRITICAL findings
for all three images (backend included; see commit `92e8a1a`). The earlier
backend HIGH findings in `CHANGELOG.md` predate the Alpine runtime and
came from the Debian base and its bundled npm CLI. Re-run the scan before
a release because base digests move. No override or floating base tag was
added.

## Stack

- **Backend:** NestJS 12 on Fastify 5, Drizzle ORM 0.45 on PostgreSQL 16,
  terminus health probes and in-process aggregated telemetry, generated OpenAPI
  types.
- **Web:** React 19.3 + Vite 8 + TanStack Router + StyleX 0.19, typed API
  client, strict production CSP, Ghost Mode default-on.
- **Dashboard:** React + Vite, typed health check and honest metrics panel.
- **Mobile:** Expo 58 / React Native 0.88 with Paper M3 theme, fail-closed
  SQLCipher gate, Ghost Mode controller, typed client; native features are
  unverified in this environment.
- **Packaging:** multi-stage non-root images, dev/prod Compose, immutable
  tag-level pinning. Mobile is intentionally not containerised.

## Bootstrap and development

Node 26.13.1 (`.nvmrc`) and npm 12.2.3, PostgreSQL 16 for DB-backed tests.

```bash
./scripts/bootstrap.sh         # install, prerequisites, environment
cp .env.example .env           # fill in generated secrets; never commit .env
make check                     # typecheck + lint + knip + tests
make db-up                     # PostgreSQL (dev Compose)
npm run db:migrate             # apply Drizzle migrations
npm start -w apps/backend      # backend on 3000 (npm run dev is a no-op in workspaces without a dev script)
make health                    # backend /health check
```

Full target table: `make help`.

### Docker

```bash
make dev-docker                # dev stack: backend 31001, web 31002, dashboard 31003
make compose-config            # validate the dev Compose file; PR CI validates both
npm run compose-config         # same, via package.json
# Production (built artifacts, no bind mounts):
SHAT_IMAGE_TAG=sha-<git-sha> SHAT_REGISTRY=<ns/> \
  docker compose -f infrastructure/docker/compose.production.yaml up -d
# prod ports: backend 31004, web 31005, dashboard 31006
```

Only host ports 31000–31099 are forwarded in the verification environment; a
reverse proxy terminates TLS and maps real public ports.

### Test suites

```bash
npm run test-unit                       # unit + component specs (root projects)
npm run test-integration                # 27 skipped without DATABASE_URL
npm run test-e2e                        # 6 passed (typed API contract)
npm run test-e2e:browser                # Playwright web + dashboard specs in Chromium
npm run test-cov -- --coverage.reporter=text --coverage.reporter=json-summary
npm run test-perf                       # vitest bench (5% regression gate vs committed baselines)
npm run test-mem                        # GC-exposed memory suite
npm run build                           # all workspaces
```

Integration tests require `DATABASE_URL` and skip otherwise. With it set, the
integration suites pass 27/27 against a real Postgres.

### End-to-end tests

Build before running either e2e suite. The backend e2e runner and the Playwright
web server both start the compiled backend at `dist/apps/backend/src/main.js`,
so that file must exist.

```bash
npm run build              # required first, produces the dist both suites start
npm run test-e2e           # backend typed API contract (vitest e2e project)
npm run test-e2e:browser   # Playwright, web and dashboard projects in Chromium
```

`npm run test-e2e` runs `vitest run --project e2e`. It spawns the built backend
from `dist/apps/backend/src/main.js` with `DATABASE_URL` removed. This suite runs
locally.

`npm run test-e2e:browser` runs `playwright test`. The config defines a `web`
project and a `dashboard` project, each in Chromium on its own fixed port. It
starts the backend from the same build plus one dev server per SPA. Browser tests
stub backend responses, so no live backend data is needed.

Chromium cannot launch in this container because `libnspr4.so` is missing and
the apt lists are not writable. The web and dashboard browser specs are authored
and listed but not executed locally. The mobile Maestro flows are authored and
statically reviewed but not executed locally; running them needs Expo auth, an
emulator, and macOS for iOS.

### Coverage and baseline

The true baseline (commit `f00088a`, before code changes) was **30.87%
statements / 13.58% branches / 40.78% functions / 31.31% lines**, with baseline
gates failing on missing database scripts and a TS5096 build error (repaired in
P0). Coverage rose to 54.73% statements (P4) and 82.2% with a real database
(P6). The latest full run (2026-12-10) measures **80.96 statements /
68.21 branches / 86.59 functions / 81.06 lines** without `DATABASE_URL` and
**86.55 / 74.45 / 90.5 / 86.66** with a real database (via `npm run test-cov`;
web `.tsx` run in their workspace suite and are not in coverage). Coverage is
enforced as gates in `vitest.config.ts`
(lines 78 / functions 84 / branches 65 / statements 78), set about three
points below those no-database totals so the gate holds in every environment. Ten committed
benchmark baselines under `apps/backend/test/perf/baselines/` gate throughput
at 5% against the fixed runner that produced them; the memory suite keeps
absolute caps with a tighter relative bound. Regenerate the baselines on the
same runner when the toolchain changes.

New UI code must use JSX: an `error`-level `no-restricted-syntax` rule on the
`createElement` identifier covers new files under `apps/web` and
`apps/dashboard` (`src` and `tests`); the 15 pre-existing files each carry a
file-level freeze comment and stay as-is (verify with
`git grep -l createElement -- apps/web apps/dashboard`; mobile is out of scope
and intentionally not frozen). A heavily
edited frozen file should migrate to JSX and lose its comment.

Mailbox polling accepts an optional opaque `cursor` query parameter for keyset
pagination over (`enqueuedAt`, `id`): pass back the `nextCursor` from the
previous poll response to resume strictly after its last fetched row, or omit
it to poll from the head. `nextCursor` is `null` when the fetched page is not
full. An invalid cursor fails closed with a 400 and no rows. The `offset`
query parameter predates the cursor, was never applied by the service, and
remains accepted-but-ignored; the cursor is the supported pagination
mechanism, and polls without one behave exactly as before.

## Architecture and decisions

Two transport modes are the target design; the security layer must never
depend on the transport (§2). What is implemented here is the Online-mode
server surface: identity and prekeys, an encrypted mailbox, a signaling
gateway, and short-lived TURN credentials. Local Mode (§3.1) nearby discovery
and WebRTC media are future work: only fail-closed TypeScript contracts exist
for native transports and calls (§3.4, §12). No client depends on the signaling
gateway yet. Real E2EE is not implemented: ADR 0006 defines an interface-only
crypto facade, and no algorithm is chosen or certified (§5.1, §5.8). The server
uses SHA-256 token hashing and HMAC for capabilities and TURN credentials; it
does not implement Argon2id, HKDF or AEAD message framing. No custom protocol
is invented.

Server: NestJS/Fastify + Drizzle/PostgreSQL. Web: React/Vite/TanStack/StyleX.
Dashboard: React/Vite. Mobile: Expo 58. ADRs and open decisions:
`docs/adr/README.md`, `docs/adr/required-adrs.md`. Deployment env vars, ports,
DB setup, backups and rollback: **`docs/operations.md`** (the runbook).

## Release

Releases are GitHub-only. There is no Play Store or App Store submission and no
Android App Bundle (AAB) is produced.

To release, push an annotated, signed `v*` tag. That push triggers
`.github/workflows/release.yml`. The workflow builds and pushes three container
images to GHCR, `shat-backend`, `shat-web` and `shat-dashboard`, each tagged
`sha-<commit>` from the git commit SHA. The tags are immutable and there is no
mutable `latest` tag. A staging smoke job checks `/health`; a `production`
environment job then records the deploy and rollback commands behind required
reviewers. CI does not deploy to a remote host by itself.

The `release.yml` workflow now builds the Android APK with local EAS (no cloud)
and attaches it to the GitHub Release automatically (job `build-mobile`), so no
manual `gh release upload` is required. That job needs the `EXPO_TOKEN`
repository secret; if it is absent, the container images are still published
and the APK can be attached manually with the GitHub CLI. This needs a token
with repository access:

```bash
gh release create v1.0.0 \
  apps/mobile/android/app/build/outputs/apk/release/app-release.apk#shat-android-1.0.0.apk \
  --verify-tag --title "SHAT v1.0.0" \
  --notes "GitHub-only release. Container images are published to GHCR under sha-<commit> tags. The signed Android APK is attached below. iOS is out of scope."
```

Rollback is redeploying the previous known-good `sha-<commit>` image tag with the
production Compose stack. See the Rollback section of `docs/operations.md` for
the commands and the database caveat. Do not use `latest` as a rollback target.

The local Android release APK is at
`apps/mobile/android/app/build/outputs/apk/release/app-release.apk`. It is signed
with a self-signed key generated by the operator and kept outside the
repository; no signing material is committed here. It is distributed only as
the GitHub Release asset above and is not uploaded to any store. iOS is out of scope
for this release, so no iOS binary is published. Mobile Maestro flows are
authored and statically reviewed but not executed locally.

## Unverified (do not claim as working)

- Native mobile builds, SQLCipher on device, Wi-Fi Direct / Wi-Fi Aware, and
  CallKit/PushKit/Core-Telecom: no device or macOS runner here. EAS builds
  stay manual until signing credentials exist; CI will not report a green
  native build. `eas build --local` still authenticates to Expo and needs a
  linked project, so it is not an offline build. A truly offline
  Android build needs JDK 17, Android SDK 36 and build-tools 36.0.0; see
  `docs/operations.md`. Signing material must be generated and kept outside the
  repository.
- End-to-end encryption: ADR 0006 fixes only the crypto **facade** boundary; no
  algorithm is chosen or certified and no E2EE claim is validated.
- TURN interop with external peers: credential minting is tested, live media
  relay is not.
- Base-image tag↔digest pairs were verified via the Docker Hub tag API on
  2026-11-22 and all three now match. A stale postgres pin was corrected.
  Re-check them before a deploy because tags can be re-pushed.
- External registry push: no real registry configured; `SHAT_REGISTRY` is a
  documented namespace placeholder, not a verified target.
- Kubernetes manifests are a separate, unvalidated deployment surface here.
