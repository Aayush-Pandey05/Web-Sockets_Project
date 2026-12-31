# HTTP and WebSocket API

[Setup](../README.md#quick-start) · [Run the complete example](../examples/broadcast.js) · [Server implementation](../src/ws/server.js)

Use HTTP to publish and read stored events. Use **one WebSocket** to watch as many matches as needed. The local defaults are `http://127.0.0.1:8000` and `ws://127.0.0.1:8000/ws`. This is a standard WebSocket endpoint with JSON messages. No Socket.IO client or subprotocol is required.

## Publish over HTTP

Send `Content-Type: application/json` on POST requests. Each successful write returns `201` with `{"data": row}` and triggers a socket broadcast. A successful list returns `200` with `{"data": [rows]}`, newest `createdAt` first. The HTTP response and the WebSocket frame can arrive in either order.

| Method and path | Behavior |
| --- | --- |
| `GET /` | Returns `{"message":"Express server is running."}`. Does not query PostgreSQL. |
| `GET /matches?limit=50` | Latest fixtures. Default 50. |
| `POST /matches` | Creates a match and broadcasts `match_created`. |
| `GET /matches/:id/commentary?limit=10` | Latest plays for one match. Default 10. An empty list can also mean the match does not exist. |
| `POST /matches/:id/commentary` | Creates a play and sends `commentary` to that match's subscribers. |

Both list endpoints accept integer limits from 1 to 100. Use a positive integer path ID. Validation failures return `400` with `error` and a `details` array of Zod issues. A database failure returns `500`. A POST for a nonexistent match currently fails the foreign key check and returns `500`.

### Create a match

Run the following in a POSIX shell with the server running. The [Node.js demo](../examples/broadcast.js) works across platforms and calculates times relative to kickoff.

```sh
curl -i http://127.0.0.1:8000/matches \
  -H 'Content-Type: application/json' \
  -d '{"sport":"football","homeTeam":"Rovers","awayTeam":"United","startTime":"2026-05-10T15:00:00Z","endTime":"2026-05-10T16:45:00Z"}'
```

`sport`, `homeTeam` and `awayTeam` must be nonempty strings. Supply both times as ISO 8601 UTC strings ending in `Z`. End must be later than start. Optional `homeScore` and `awayScore` are nonnegative integers defaulting to zero. The server assigns `id`, `createdAt` and `status`. At insertion, the match is `scheduled` before kickoff, `live` from kickoff until the end, and `finished` at or after the end.

### Browser client

Use the `data.id` from the previous response in place of `7`. Run this in the browser console on the local server's root page. Wait for `Following match` before publishing a play. To also see the initial `match_created` announcement, open a connection before creating the fixture.

```js
const matchId = 7;
const url = new URL("/ws", location.href);
url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
const feed = new WebSocket(url);
function command(type) {
  feed.send(JSON.stringify({ type, matchId }));
}
feed.onmessage = ({ data }) => {
  const frame = JSON.parse(data);
  switch (frame.type) {
    case "welcome":
      command("subscribe");
      break;
    case "subscribed":
      console.log("Following match", frame.matchId);
      break;
    case "match_created":
      console.log("New fixture", frame.data);
      break;
    case "commentary":
      console.log(frame.data.matchId, frame.data.minute, frame.data.message);
      break;
    case "unsubscribed":
      console.log("Stopped following", frame.matchId);
      break;
    case "error":
      console.warn(frame.message);
  }
};
feed.onclose = ({ code }) => console.log("Disconnected", code);
```

Call `command("unsubscribe")` to stop receiving plays for this match. Call `feed.close()` to disconnect entirely.

### Publish a play and read it back

Replace `7` with the same ID used by the browser.

```sh
curl -i http://127.0.0.1:8000/matches/7/commentary \
  -H 'Content-Type: application/json' \
  -d '{"minute":12,"sequence":1,"period":"1H","eventType":"save","team":"United","message":"A header goes over the bar."}'

curl 'http://127.0.0.1:8000/matches/7/commentary?limit=5'
```

| Field | Type | Meaning |
| --- | --- | --- |
| `minute` | Nonnegative integer | Elapsed match minute. Zero is valid. |
| `sequence` | Integer | Publisher's event number. Uniqueness and ordering are not enforced. |
| `period`, `eventType` | Nonempty strings | Use sport-specific labels such as `1H` and `save`, or `Q2` and `foul`. |
| `message` | Nonempty string | Text for the audience. |
| `actor`, `team` | Optional strings | Participant and team. |
| `metadata` | Optional JSON object | Additional sport-specific fields. |
| `tags` | Optional string array | Labels for filtering in the client. |

The server sets `id`, `matchId` and `createdAt`. Omitted optional fields appear as `null` in a stored row. Use PostgreSQL integer ranges for numeric fields.

## WebSocket protocol

Open `/ws` and send one JSON object per text message. Incoming messages are limited to 1 MiB. The server pings clients every 30 seconds and terminates a connection if it is still waiting for a pong on the next check. Browsers and the `ws` library handle pong frames automatically.

| Client sends | Server replies |
| --- | --- |
| Open the connection | `{"type":"welcome"}` |
| `{"type":"subscribe","matchId":7}` | `{"type":"subscribed","matchId":7}` |
| `{"type":"unsubscribe","matchId":7}` | `{"type":"unsubscribed","matchId":7}` |

Use a positive safe integer for `matchId`. Quoted IDs are invalid. Commands are idempotent and acknowledged each time. A subscription records interest without checking the database. It does not send a snapshot or verify that the match exists.

### Broadcast frames

All connected clients receive `match_created`. This example assumes a match created before kickoff.

```json
{
  "type": "match_created",
  "data": {
    "id": 7,
    "sport": "football",
    "homeTeam": "Rovers",
    "awayTeam": "United",
    "status": "scheduled",
    "startTime": "2026-05-10T15:00:00.000Z",
    "endTime": "2026-05-10T16:45:00.000Z",
    "homeScore": 0,
    "awayScore": 0,
    "createdAt": "2026-05-10T14:50:00.000Z"
  }
}
```

Only connections subscribed to match 7 receive this `commentary` frame. Read the match ID from `data.matchId`.

```json
{
  "type": "commentary",
  "data": {
    "id": 42,
    "matchId": 7,
    "minute": 12,
    "sequence": 1,
    "period": "1H",
    "eventType": "save",
    "actor": null,
    "team": "United",
    "message": "A header goes over the bar.",
    "metadata": null,
    "tags": null,
    "createdAt": "2026-05-10T15:12:00.000Z"
  }
}
```

### Errors and limits

These application errors keep the connection open.

| Cause | Frame |
| --- | --- |
| Malformed JSON | `{"type":"error","message":"Invalid JSON"}` |
| Missing or unsupported command, including publish attempts | `{"type":"error","message":"Unknown command"}` |
| Missing or invalid ID on a supported command | `{"type":"error","message":"Invalid matchId"}` |

An upgrade outside `/ws` gets HTTP `404`. Arcjet denial can return `403` or `429` before the connection opens. The [configured windows](../src/arcjet.js) are 50 HTTP requests per 10 seconds and 5 upgrades per 2 seconds, with dry-run mode for development. The upgrade check runs once per connection. A thrown protection error returns `500` during upgrade or `503` on protected HTTP routes.

### Reconnecting

1. Reconnect with capped exponential backoff and jitter. Keep the list of intended match IDs locally.
2. After `welcome`, subscribe again. Buffer incoming plays while fetching `GET /matches/:id/commentary?limit=100` after each acknowledgement.
3. Merge history and buffered plays by commentary `id` to remove overlap. Reverse the newest-first history for a chronological display. Handle equal timestamps explicitly in your UI.

A gap longer than the most recent 100 plays may be unrecoverable through this API. There is no cursor, automatic retry, guaranteed replay or idempotency key for POST requests. See the [roadmap](../ROADMAP.md).
