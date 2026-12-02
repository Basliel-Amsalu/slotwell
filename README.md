# Slotwell

**Good space. A shared plan.** A React/TypeScript room-booking SaaS prototype backed by Cloudflare Workers and D1, with atomic slot reservations and revocable read-only guest views.

[Open the live workspace](https://slotwell.issue-atlas.workers.dev/)

## This milestone

A browser gets an isolated seven-day demo workspace, three fictional rooms and two clearly labeled sample reservations. Owners can reserve a room, inspect/cancel reservations, retain their history, issue 24-hour guest links and revoke those links. Guests see the same confirmed schedule but cannot change it. A native agenda offers the same reservation details as the visual board. Phone screens use the agenda and booking form without horizontal page scrolling.

All schedule times are **East Africa Time (UTC+3)**. Reserve 30-minute slots between 08:00 and 18:00 over seven calendar days, for up to three hours at a time. Intervals are half-open: a 10:00–11:00 reservation can sit next to 11:00–12:00.

This is a bounded SaaS demonstration, not a production account or identity system. Owner access belongs to an opaque browser cookie; there is no password, recovery, workspace switcher, member editor, recurring booking, billing or real email delivery. Use fictional titles. No payment workflow is needed for this milestone.

## Local setup

Use Node.js 22.13+ (the local SQLite adapter uses `node:sqlite`). Python 3 is optional for the HTTP smoke checker.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run build
npm run dev
```

Open `http://127.0.0.1:4184/`. The development server runs the actual Worker API against persistent `.data/slotwell.sqlite`, and Vite serves React. The SQLite adapter applies numbered migrations once and enables foreign keys. Runtime data, dependencies, local Wrangler state and credentials are ignored by Git.

## Architecture walkthrough

### A reservation owns slots, not just a date range

`bookings` holds the reservation, a per-workspace request key, a canonical payload hash, status and version. `booking_slots` owns each occupied half-hour. Its primary key is **(resource_id, minute)**, and a composite foreign key ties each occupied slot to the same booking, resource and workspace.

Creation uses a single D1 batch: insert one guarded booking, insert every half-hour slot, and append its activity event. A shared-slot uniqueness conflict rolls back the entire batch, including an earlier free slot and the booking header. There is no “check availability, then assume the later insert is safe” race. A room lookup checks workspace membership; the composite foreign key also protects that relation in storage.

The first successful request key determines the canonical booking. Concurrent/repeated identical requests return it without adding slots or activity. A changed payload under the same key returns 409. The frontend preserves its key after network failure. A committed retry is acknowledged even after the original start time, and replaying a canceled reservation never resurrects it.

### Cancellation preserves evidence and releases the lock

A cancellation batch conditionally appends an activity event while the booking is still confirmed at the expected version, updates its status/version, and deletes its occupied slots. A stale concurrent cancel cannot add a second event. The original booking remains in owner history. To move a reservation in this milestone, cancel and create a new one; there is no atomic rescheduling operation yet.

### Workspace and role boundaries are server-side

The Worker hashes random 256-bit session tokens with SHA-256 and issues HttpOnly, SameSite=Strict cookies, with Secure over HTTPS. Every data route scopes queries to the authenticated workspace. Booking/room/invite identifiers are not access credentials. Every mutation requires the owner role on the server; guests cannot gain write access by changing the interface or request body.

Guest links carry a separate random capability in a URL fragment. It is removed from the browser address before the join request. Only its hash is stored in D1. Joining exchanges it for a viewer session whose expiry is bounded by the invite and workspace. Existing owner sessions cannot be silently replaced by guest access in that browser. A revoked/expired invite denies subsequent guest API requests, including already joined guests. Revocation cannot retract information already viewed or an in-flight response authorized before revocation.

D1 sessions start with `first-primary` for sequential read/write consistency. SQL writes use `DB.batch` rather than explicit transaction-control statements. Primary references: [D1 batch semantics](https://developers.cloudflare.com/d1/worker-api/d1-database/), [supported transaction handling](https://developers.cloudflare.com/d1/sql-api/sql-statements/).

### Input and resources stay bounded

Writes require same-origin JSON; cross-site fetch metadata is rejected. The body is capped while streaming at 4 KB. Identifiers, title characters, time alignment, EAT business hours and future booking windows are checked on the server. Unknown fields are rejected. API responses are not cached and do not include session/invite hashes or workspace identifiers. The public health response contains only service metadata.

Limits: 100 active demo workspaces, three fixed rooms each, 200 total reservations including canceled history, three active guest links (thirty issued links total), ten active guest sessions per link, seven-day workspace expiry and at most 24-hour guest access. Expired workspaces are lazily deleted when another demo is created; expiry is always checked even before cleanup. Activity is retained with the demo. This is not an abuse-resistant production signup system.

## Checks

**18 SQLite-backed API tests** cover secure hashed sessions, EAT validation, atomic reservation/slot/activity persistence, partial-batch rollback, concurrent overlap, adjacency, separate rooms, idempotency, canceled/late retry behavior, version-safe cancellation, known-ID workspace isolation, guest read-only scope, owner preservation, revocation, expiry/cascades, request limits and database-enforced quotas. An injected activity-write failure verifies that unexpected errors also roll back every reservation component.

The browser has verified create → reload → conflict rejection → inspect → cancel → history, plus actual guest-link creation/revocation. A same-origin iframe fixture in `tests/responsive.html` tests real 390 px and 1440 px viewport widths; phone reservation/cancellation and no page overflow passed. The test fixture is excluded from the production build.

The HTTP smoke checker uses **two fresh synthetic workspaces**, races two overlapping reservations, verifies retry/isolation, joins a guest, denies guest writes, checks stale cancellation and released time, then revokes the guest link. It prints no tokens or cookies. Its test reservations are canceled; their history remains until demo expiry.

```sh
python scripts/smoke.py http://127.0.0.1:4184
```

These are functional checks, not a throughput, security certification or real-customer usage claim. The GitHub workflow runs API tests, TypeScript validation, Vite build and a Worker packaging dry-run. It does not carry a cloud deployment secret.

### Published verification

The live Workers/D1 deployment passed the same synthetic HTTP checks, including one winner from two simultaneous overlapping reservations and denied reads after guest revocation. Browser checks verified hosted creation, reload persistence, cancellation, guest-link controls and owner preservation when a guest link is followed in an already-open tab. The fragment is removed before the join request. Test links were revoked and test reservations canceled.

Linux CI [run 46840460020](https://github.com/Basliel-Amsalu/slotwell/actions/runs/46840460020) passed all 18 API tests, TypeScript validation, Vite production build and Worker packaging. Node 22 type declarations are pinned to keep clean-install peer resolution consistent across platforms. The smoke client identifies itself explicitly as `SlotwellVerification/1.0`; the hosting edge rejected Python's default client signature during initial verification.

## Free deployment

`wrangler.jsonc` binds one D1 database and the built frontend to one Worker. Deploy from an account on **Workers Free**, without a payment method or upgrade. [Cloudflare D1 Free limits](https://developers.cloudflare.com/d1/platform/pricing/) and [Workers Free limits](https://www.cloudflare.com/plans/developer-platform/) apply; exhausted free quotas can make the demo unavailable. Do not upgrade automatically.

```sh
npm run build
node node_modules/wrangler/bin/wrangler.js d1 migrations apply slotwell --remote
node node_modules/wrangler/bin/wrangler.js deploy
```

Authenticate Wrangler through its secure login/keyring mechanism. No Cloudflare credential, guest capability or cookie belongs in source control or documentation. The committed database identifier is configuration, not a credential. There are no AI integrations, paid APIs, payment cards, notification messages or third-party font/analytics requests.

## Extension exercises

- Add verified accounts, workspace switching and explicit recovery before treating owner access as a production identity.
- Implement atomic rescheduling: acquire the new slots and release the old slots in one guarded transaction, then test crossing moves.
- Model room-local timezones with explicit daylight-saving behavior instead of extending the current fixed EAT arithmetic casually.
- Add an editing member role with operation-level permissions; keep guest access read-only.
- Add bounded rate limits and durable retention/deletion controls before opening public signup.
- Add browser automation to CI and verify owner/guest flows in independently isolated browser contexts.

MIT licensed. Built by Basliel Amsalu. [Project design brief](DESIGN.md).
