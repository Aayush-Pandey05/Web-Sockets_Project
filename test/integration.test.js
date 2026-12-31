import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { broadcastExample } from "../examples/broadcast.js";

test("HTTP writes persist in PostgreSQL and reach the example WebSocket client", {
  skip: !process.env.TEST_DATABASE_URL && "Set TEST_DATABASE_URL to a disposable PostgreSQL database",
  timeout: 30_000,
}, async (t) => {
  // Scope the app's pool to this test process. Never fall back to the developer database.
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  const { pool, db } = await import("../src/db/db.js");
  const { migrate } = await import("drizzle-orm/node-postgres/migrator");
  const { createServer } = await import("../src/server.js");
  t.after(() => pool.end());
  await migrate(db, { migrationsFolder: "./drizzle" });

  const server = createServer((_req, _res, next) => next(), {
    protect: () => ({ isDenied: () => false }),
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const { match, event, received } = await broadcastExample(url);
  assert.equal(match.status, "live");
  assert.equal(event.matchId, match.id);
  assert.deepEqual(received, event);

  const path = `${url}/matches/${match.id}/commentary`;
  const invalid = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ minute: 13, message: "Missing fields" }),
  });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error, "Invalid commentary payload.");
  const history = await fetch(path);
  assert.deepEqual(await history.json(), { data: [event] });
  const matches = await fetch(url + "/matches?limit=1");
  assert.deepEqual(await matches.json(), { data: [match] });
});
