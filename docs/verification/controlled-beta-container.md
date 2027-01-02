# Controlled beta — local reconciliation and API image verification

Date: 2027-01-02 (WAT). Scope: local reconciliation only; no publishing, remote CI invocation, spending, restoration, or deployment. Public production is not accepted.

## Candidate identity

- Original main: `43aaca717ce727e392744730540e9f7fdffe9376` (PR #138 merged).
- Original draft PR #132 head: `5da137eeb222e79b5790f545296cfd0497cac06f` (29 ahead / 6 behind main).
- Local branch: `local/controlled-beta-20270102`. Both parents merged without conflicts; no original remote branch changed.
- Prior Dec 30 archive SHA-256 `871c4174edfb0a2ec5ecae14a1ad44207f8a5652778bb1cc7ff3a9c4d1de5990` was independently verified and remains untouched. This branch is **not** that archive: main has 22 SQL migration files; the archive had an additional review uniqueness migration and other API/storage/AI changes. Reconcile those separately before any restore or production deployment.

## Changes

Keep lockfile-based backend `npm ci`, pinned pnpm and frozen database package install, generated Prisma client with loopback dummy values, spatial runtime dependencies, non-root Node 22 runtime, strict TLS and IPv4-first DNS without executing a shell. Readiness checks the public health response's body, not only its HTTP status. The existing public health contract stays HTTP 200 for degraded and connected responses; readiness fails when disconnected. No payment, pricing or product behavior changed beyond the approved #132 integration.

The old #132 public-health CI step was removed from normal CI because it probed a different deployed revision through legacy ingress. The script itself remains available for separate postdeployment checks. The new workflow neither uses cloud credentials nor invokes live provider integrations.

## Local verification

- Clean backend `npm ci` and 241/241 backend tests with a cleared environment.
- Frontend frozen pnpm install and 158/158 frontend/spatial tests, TypeScript and Next.js production build with no production secrets provided.
- Database package frozen pnpm install, Prisma Client v7.8.0 generation using loopback dummy URLs, and 5/5 database package tests passed.
- `git diff --check`, Bash syntax, JS syntax and static workflow trigger/permissions checks passed. Action checkout SHA pinned to verified v4.2.2 tag.
- Local Docker/Podman runtime is blocked by host permissions; image build and TLS fixture runtime have **not** executed.
- Existing regular CI still references repository secrets. Review those settings before updating the existing PR or opening a new one; ordinary PR updates can trigger normal CI independently of this verification workflow.

## Future execution (separate approval required)

1. Approve publication of the exact local candidate to a new isolated branch (no force-push; original PR #132 unchanged). No GitHub output was published in this task.
2. Review ordinary CI's repository-secret and usage boundaries before opening/updating a PR. Approve any CI minutes separately.
3. The new `.github/workflows/container-verification.yml` supports the `container-verification-approved` label event on a same-repo PR to main, or a manual dispatch once GitHub registers the workflow. It does not run on ordinary pushes or PR updates. Apply the label/dispatch only after approval; approval must bind the current candidate SHA. Workflow checks the PR merge revision when invoked by label, not merely its head; record that exact SHA.
4. Acceptance: build API image, validate non-root Node 22, install locked dependencies, migrate disposable PostgreSQL, strict TLS with throwaway CA, empty real listing response, and reject database-disconnected readiness. Capture workflow result and logs. No registry push or deployment in that job.
5. Before production: reconcile the 23-migration restore candidate against this 22-migration tree and direct PR #132 integration; verify credential rotation, AWS runtime and DNS, real-data recovery and rollback, and signed payment/handover acceptance. Keep production DB and DNS changes separately authorized.

AWS alternative remains blocked: account ending 5788, Ohio CodeBuild Linux/Small concurrent quota 0, case 179863149400259 open. Prior S3 archive retention expired; preserved local ZIP is available.
