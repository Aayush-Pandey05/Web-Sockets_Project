# Web-Sockets_Project

**A reusable real-time sports broadcasting backend for match announcements and live text commentary.** Publish a play once over HTTP. A fixture list can show new matches as they appear, while a match page receives only the play-by-play its viewer follows.

[![Tests](https://github.com/Aayush-Pandey05/Web-Sockets_Project/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/Aayush-Pandey05/Web-Sockets_Project/actions/workflows/test.yml)
[![License: ISC](https://img.shields.io/badge/license-ISC-blue.svg)](LICENSE)

[Quick start](#quick-start) · [API and examples](docs/API.md) · [Runnable client](examples/broadcast.js) · [Roadmap](ROADMAP.md)

A student league can use a scorer's console to publish football saves, basketball fouls or hockey goals. A website, mobile client and stadium display can all consume the same event stream. You supply the events and build the display. The server stores the match timeline in PostgreSQL and pushes new events over standard WebSockets.

## Architecture

```mermaid
flowchart LR
    P["Scorer or feed adapter"] -->|HTTP POST| H
    V["Viewer"] -->|HTTP GET history| H
    subgraph Node["One Node.js process, one port"]
        H["Express + Arcjet middleware"] --> R["Zod validation and routes"]
        R --> D["Drizzle ORM"]
        R -->|After insert| W["WebSocket broadcaster"]
        U["Arcjet upgrade check"] --> W
        W <--> S["Match ID to socket sets"]
    end
    D <--> DB[("PostgreSQL")]
    V -->|Upgrade /ws| U
    W -->|match_created| A["All connections"]
    W -->|commentary| B["Match subscribers"]
```

- **Discovery** — `POST /matches` stores a fixture and sends `match_created` to every open connection. Use `GET /matches` for fixtures that already exist.
- **Play-by-play** — Subscribe to one or more match IDs on `/ws`. After `POST /matches/:id/commentary` inserts a row, the server forwards that row to the relevant sockets. A repeated subscription still delivers one copy.
- **History** — Commentary survives a restart. Subscriptions live in memory and end when a socket closes. After reconnecting, subscribe again and fetch recent history. [Recovery details](docs/API.md#reconnecting) explain the limits.

## Quick start

Use **Node.js 24** with npm, **PostgreSQL** and an [Arcjet](https://app.arcjet.com/) key for the running server. To try the socket tests first, you only need Node.js and npm.

```sh
git clone https://github.com/Aayush-Pandey05/Web-Sockets_Project.git
cd Web-Sockets_Project
npm ci
npm test
```

### 1. Prepare the database and environment

Use an existing empty development database or start a local PostgreSQL instance with Docker. This command matches the credentials in [`.env.example`](.env.example).

```sh
docker run --name sports-db -e POSTGRES_PASSWORD=sports -e POSTGRES_DB=sports -p 127.0.0.1:5432:5432 -d postgres:16
docker exec sports-db pg_isready -U postgres -d sports
```

Wait for `accepting connections`. Copy `.env.example` to `.env` with `cp .env.example .env` or `Copy-Item .env.example .env` in PowerShell. Set `ARCJET_KEY` and adjust `DATABASE_URL` if you supplied your own database.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string for migrations and the application. |
| `ARCJET_KEY` | Required at server startup, including development. Keep it server-side. |
| `ARCJET_ENV` | Use `development` for the demo. The rules run in dry-run mode for `development` or `DRY_RUN`. Otherwise they run live. Falls back to `NODE_ENV` when unset. |
| `HOST` | The example binds to `127.0.0.1`. The application default is `0.0.0.0`. |
| `PORT` | HTTP and WebSocket listener, default `8000`. |

### 2. Migrate and start

```sh
npm run db:migrate
npm start
```

Use `npm run dev` to restart on source changes. Opening [http://127.0.0.1:8000/](http://127.0.0.1:8000/) checks that Express is running. Request [the match list](http://127.0.0.1:8000/matches) to exercise the database as well.

### 3. Broadcast a play

In a second terminal in the repository, run the [Node.js example](examples/broadcast.js).

```sh
npm run demo
```

It connects to `/ws`, creates a live fixture, waits for `match_created`, subscribes, waits for `subscribed` and publishes a save. Each run **writes one match and one commentary row**. The match ID varies.

```text
Match #1: Rovers vs United
12' United's keeper tips a header over the bar.
```

For a different server use `npm run demo -- http://127.0.0.1:9000`. To connect your own client, see the [browser example and JSON messages](docs/API.md#browser-client).

## Tests and development

`npm test` runs Node's built-in test runner. [Validation tests](test/validation.test.js) cover time boundaries, scores, query limits and commentary fields. [Socket tests](test/websocket.test.js) use loopback clients to verify filtering, duplicate subscriptions, unsubscribe, error recovery and denied upgrades.

The [integration test](test/integration.test.js) runs when `TEST_DATABASE_URL` is set in the shell. It applies migrations, runs the demo against an ephemeral HTTP server, compares the stored row to the delivered frame and checks that an incomplete event returns `400`. Tests substitute local Arcjet decisions. They never need a real key.

Use a **separate disposable database**. The test leaves its sample rows there. With the Docker container above, create the test database once and run the suite.

```sh
docker exec sports-db createdb -U postgres sports_test
TEST_DATABASE_URL=postgresql://postgres:sports@127.0.0.1:5432/sports_test npm test
```

In PowerShell, after creating the test database, run

```powershell
$env:TEST_DATABASE_URL = "postgresql://postgres:sports@127.0.0.1:5432/sports_test"
npm test
```

[GitHub Actions](.github/workflows/test.yml) provisions PostgreSQL 16 and runs the full suite on pushes and pull requests.

| To change | Start here |
| --- | --- |
| HTTP routes and payloads | [Routes](src/routes) and [Zod schemas](src/validation) |
| Connection lifecycle and broadcasts | [WebSocket server](src/ws/server.js) |
| Request protection | [Arcjet rules](src/arcjet.js) and [server wiring](src/server.js) |
| Persistent fields | [Database schema](src/db/schema.js). Run `npm run db:generate`, review the SQL in [drizzle](drizzle), then run `npm run db:migrate`. |

Contributions are welcome. For a protocol change, include the request and response in the [API reference](docs/API.md) and add a test that demonstrates the behavior.

## Deployment limits

- **Run a single instance.** A write on one process cannot reach subscribers on another. A database insert and its broadcast are separate steps. There is no durable delivery queue or automatic replay.
- **Restrict write access.** The API has no publisher authentication. Keep it private or enforce access at a gateway before accepting traffic. Arcjet checks HTTP requests and upgrades. Its rules do not establish who owns a match.
- **Plan for the client environment.** Forward WebSocket upgrades to `/ws` and use HTTPS and WSS for public traffic. Serve browser clients from the same origin or configure cross-origin HTTP access at your proxy.
- **Scores and status are snapshots.** The server calculates status when creating a match. Posting a goal does not update its score. There is no score update endpoint or background status job.

See the [development roadmap](ROADMAP.md) for proposed work and acceptance criteria.

## License

Released under the [ISC License](LICENSE).
