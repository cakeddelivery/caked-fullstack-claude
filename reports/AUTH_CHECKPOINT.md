# Auth checkpoint — 20 September 2026

## Status

**READY FOR MANUAL TESTING — Auth only**

RBAC, dispatch, merchant, finance, order, and Hermes modules have not been started.

## Verified commands

```text
npm run db:migrate       PASS — dedicated PostgreSQL 16 local database
npm run test:auth        PASS — 8 test cases from one source file after runner scoping cleanup
npm run typecheck        PASS
npm run lint             PASS
npm run build            PASS — API and Auth web assets
```

The verified scoped Auth runner is `npm run test:auth`. The earlier count of 16 came from running the same eight tests in both source and built output; it was not 16 distinct tests or assertions.

## Covered behavior

- Guest creation with a limited session.
- OTP request and verified login through a provider adapter.
- OTP expiry, bounded attempts, replay denial, and safe provider failure.
- PostgreSQL persistence for users/customers/devices/sessions/challenges.
- Session token hashing and no token/OTP hash response leakage.
- `/auth/me` with `SELF` role context.
- Session/device ownership isolation and revoke.
- Logout invalidation.
- Guest conversion in place with audit trail and old Guest session revocation.
- Health/readiness and validation/error envelope.

## Manual test

1. Start the dedicated local database once: `npm run db:local`.
2. Apply migration: `npm run db:migrate` using `.env.auth-local`.
3. Build: `npm run build`.
4. Start server: `npm run start:local`.
5. Open <http://127.0.0.1:3000/>.
6. Test Guest, WhatsApp OTP form, session/device list, and revoke/logout behavior.

The local OTP integration test uses an isolated test provider. A real WhatsApp provider is intentionally not enabled until the Owner selects and provisions an approved provider and secrets.

## Known limitations / decisions required

- OTP production delivery provider, credentials, retry/SLA, and template remain unselected.
- Production/staging PostgreSQL, R2, HTTPS, secret manager, backup/restore, and retention values remain deployment prerequisites.
- Numeric approval thresholds remain intentionally undefined by `APPROVAL_MATRIX.md`; Auth does not invent them.
- Browser visual screenshot capture timed out once in the in-app browser; DOM smoke checks confirmed the Auth page, Guest toggle, labeled inputs, and buttons render at a 590×760 viewport.
