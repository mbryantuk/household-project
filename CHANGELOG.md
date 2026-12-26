# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

Health-audit remediation (see `docs/HEALTH_AUDIT_2026-12-26.md`). Note: entries for 3.3.1–3.3.11 were never recorded; backfilling them requires release history that is not present in the repo.

### Fixed

- **Security (critical):** field-level encryption `decrypt()` called `createCipheriv` instead of `createDecipheriv`, so every encrypted value silently returned garbage on read. The encrypt-at-rest path was correct, which is why this went unnoticed — no test had ever verified a decrypt round-trip. (`services/crypto.js`)
- **Security:** `recurring_costs.metadata` is now actually encrypted at rest. `ENCRYPTED_FIELDS` declared it, but the route wrote `JSON.stringify(metadata)` straight to SQLite; it is now wired through `autoEncrypt()` / `decryptData()` like assets/vehicles/finance. (`routes/recurring_costs.js`)
- **Reliability:** `/api/system/status` and `/api/system/metrics` — the deploy health-check cutover target — awaited the DB with no try/catch. Express 4 does not catch async rejections, so the request hung forever when Postgres was down. Both are now guarded. (`App.js`)
- **Reliability:** `finance_profiles` POST/PUT/DELETE handlers are guarded against unhandled async rejections, and POST no longer echoes the unvalidated request body back in its success response. (`routes/finance_profiles.js`)

### Added

- **Tests:** encryption round-trip coverage — `tests/crypto.test.js` (service-level encrypt/decrypt/isEncrypted) and `tests/recurring_costs.test.js` (encrypt-at-rest + decrypt-on-read + re-encrypt). The server suite is now 26 suites / 99 tests.

### Changed

- **Docs:** corrected stale references — README "Express 5" → Express 4 (and Postgres global registry), removed the long-removed Clerk integration from `SECURITY.md` / `ARCHITECTURE.md`, and corrected `todo.md` items 241 (email delivery is stubbed) and 271 (the Plaid mock never existed).

## [3.3.0] - 2026-02-23

### Added

- **UX:** Implemented **Global Command Bar (Ctrl+K)** powered by `kbar`. Users can now rapidly navigate between modules, access security logs, and execute common actions with keyboard shortcuts.
- **Real-time:** Integrated **Socket.io** for instant dashboard updates. The system now automatically broadcasts sensitive data changes to all connected household members, triggering silent TanStack Query cache invalidations for an "always-live" feel.
- **UX:** Implemented **Dashboard Grid System (v2)** using `react-grid-layout`. Users can now fully customize their dashboard via drag-and-drop, with layout persistence saved to their global profile.
- **Auth:** Integrated **Clerk Identity Provider**. This enables enterprise-grade MFA, Passkeys, and secure social login with automatic local user profile and tenancy synchronization.
- **Security:** Implemented **Infisical Secrets Management**. All sensitive configuration is now securely stored and fetched during server startup.
- **Architecture:** Completed the **Migration to Centralized PostgreSQL**. All global identity, tenancy, and telemetry data have been migrated from SQLite to Postgres.
- **Infrastructure:** Integrated **BullMQ & Redis** for high-performance background job processing.
- **Infrastructure:** Integrated **S3-Compatible Storage Abstraction** for handling household assets.
- **Security:** Implemented **Immutable Audit Logging** backed by PostgreSQL.
- **Security:** Introduced **Systemic Field-Level Encryption** (AES-256-GCM).
- **Security:** Implemented **API Rate Limiting** with tiered thresholds.
- **Testing:** Introduced **Deterministic Seeding** using `@faker-js/faker`.

... [Rest of file unchanged]
