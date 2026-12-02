# Slotwell

A shared-room booking board for a fictional creative workspace. This milestone is a bounded SaaS prototype with anonymous owner workspaces and revocable guest viewing, not a production account or billing system.

## Identity

White, near-black ink and saturated raspberry, with lavender and pale rose reservations. Heavy compact sans-serif headings, clear 16px body copy and tabular time labels. The central object is a day planner: date rail, room rows, timed blocks and a reserve-room form. Avoid dark portfolio heroes, stock tables, proof graphs and kanban cards.

## Composition

A compact wordmark and workspace-role badge. A large plain-language date heading sits above a seven-day strip. Desktop uses a horizontally ruled schedule with a small booking form to the side; phones use time-first room agendas and a full-width form. A separate history drawer retains canceled entries. No full-page horizontal scrolling.

## Behavior

Owner actions: reserve, cancel with a version check, issue a 24-hour read-only link, revoke it. Guest actions: view the same schedule and refresh. All times are explicitly East Africa Time (UTC+3), with whole 30-minute slots from 08:00 to 18:00. Endpoints are half-open, so adjacent reservations are valid. No payments are relevant to this milestone.

Every write needs server enforcement; hidden buttons are not authorization. Conflicts use a database uniqueness constraint over room/time slots, not only a prior availability query. A reservation, all occupied slots and its activity event commit together. Repeated request keys cannot create duplicate reservations. Forms keep their request key after a network failure.

## Scope and privacy

Seven-day isolated demo workspaces, 200 reservations each, three fixed rooms and up to three active guest links. Guest-link capability is shown only at creation, stored hashed, expires within 24 hours and is invalidated by revocation. No emailed links, real test messages, AI APIs, accounts, payment cards or paid infrastructure. Explicit role, timezone, expiry and storage scope in the product. Use real labels, visible focus, live status, reduced-motion support and accessible agenda alternatives to the visual grid.
