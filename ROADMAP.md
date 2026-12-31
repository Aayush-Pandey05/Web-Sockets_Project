# Development roadmap

The current server supports one process, HTTP publishing, persisted history and per-match WebSocket feeds. The next priority is letting a league control who can publish before it puts a feed online. These are proposed milestones in dependency order. Dates depend on implementation and testing.

## 1. Give scorers controlled access

Today any caller that passes the request checks can publish. A scorer also gets a generic database error when posting to a missing match.

- [ ] Add publisher credentials and match-level permissions for writes. Keep public fixture and commentary reads available.
- [ ] Return `404` for missing matches on commentary creation and remove database error details from HTTP responses.
- [ ] Bound subscriptions per socket and commands per interval. Document the limits and how a client should recover.

**Acceptance test** — Use two scorers assigned to different matches and a read-only viewer. Verify that missing credentials return `401`, cross-match writes return `403`, and denied writes create no rows or events. Confirm that the viewer can still subscribe and that one noisy client cannot interrupt another.

## 2. Keep the scoreboard current

The database stores initial scores and the creation-time status. A commentary event has no automatic effect on either.

- [ ] Add an authorized score update route using [the existing score schema](src/validation/matches.js). Allow corrections and reject stale updates with a version check.
- [ ] Connect [status synchronization](src/utils/match-status.js) to a scheduled job. Emit match-scoped score and status events after committed changes.
- [ ] Update the [API examples](docs/API.md) and add a scoreboard client that starts from a stored snapshot.

**Acceptance test** — Advance a controlled clock through kickoff and full time. Two viewers of the same match see the same transitions and corrected score. A viewer of a different match gets neither. A fresh read after a restart returns the final values.

## 3. Recover missed plays without duplicates

A reconnecting viewer can currently fetch only the latest 100 entries. A publisher retry can create duplicate plays.

- [ ] Add a publisher-supplied idempotency key with a database uniqueness constraint scoped to the match.
- [ ] Add an indexed, stable per-match cursor for history and define how to merge paginated rows with live events. Include concurrent inserts and tied timestamps in the design.
- [ ] Add a reconnect example with bounded retries, resubscription and deduplication.

**Acceptance test** — Disconnect a client for 250 events, retry one write and reconnect while publishing continues. Compare the reconstructed timeline against stored rows. Every committed play must appear once in the client's display.

## 4. Support multiple server instances

The current subscriber registry lives in [one Node.js process](src/ws/server.js). A second replica cannot see the first replica's broadcasts.

- [ ] Write outbound events transactionally with match changes. Relay them to each instance through a shared broker and deduplicate by event ID.
- [ ] Set a buffer limit for slow consumers and track open sockets, dropped connections, relay lag and publish-to-receive latency.
- [ ] Publish a reproducible load test with client counts, event rates, hardware, p50 and p95 latency, and observed failures.

**Acceptance test** — Connect viewers to two instances, publish through either instance, then restart one during a broadcast. Verify isolation across matches and use the recovery path from milestone 3 to reconcile missed events.

## Contributing

Start with a focused failing test. Describe any wire-format or migration changes in the pull request, update the examples and run the [full PostgreSQL suite](README.md#tests-and-development). For a new dependency, explain which milestone requires it and how a local contributor can run it.
