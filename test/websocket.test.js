import assert from "node:assert/strict";
import { on, once } from "node:events";
import http from "node:http";
import test from "node:test";
import WebSocket from "ws";
import { attachWebSocketServer } from "../src/ws/server.js";

async function start(t, protection = { protect: () => ({ isDenied: () => false }) }) {
  const server = http.createServer();
  const broadcasts = attachWebSocketServer(server, protection);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `ws://127.0.0.1:${server.address().port}/ws`;
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) socket.terminate();
    await new Promise((resolve) => server.close(resolve));
  });

  async function connect() {
    const socket = new WebSocket(url);
    sockets.push(socket);
    const messages = on(socket, "message", { close: ["close"], signal: t.signal });
    async function next() {
      const { value, done } = await messages.next();
      assert.equal(done, false, "connection closed before the expected message");
      return JSON.parse(value[0].toString());
    }
    assert.deepEqual(await next(), { type: "welcome" });
    return {
      next,
      async send(command) {
        socket.send(typeof command === "string" ? command : JSON.stringify(command));
        return next();
      },
    };
  }
  return { ...broadcasts, connect, url };
}

test("announcements reach everyone, commentary reaches only current subscribers", { timeout: 5000 }, async (t) => {
  const server = await start(t);
  const first = await server.connect();
  const second = await server.connect();
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await first.send({ type: "subscribe", matchId: 7 }), { type: "subscribed", matchId: 7 });
  }
  assert.deepEqual(await second.send({ type: "subscribe", matchId: 8 }), { type: "subscribed", matchId: 8 });

  const event = { matchId: 7, id: 42, message: "Save" };
  server.broadcastCommentary(7, event);
  assert.deepEqual(await first.next(), { type: "commentary", data: event });
  assert.deepEqual(await first.send({ type: "unsubscribe", matchId: 7 }), { type: "unsubscribed", matchId: 7 });
  server.broadcastCommentary(7, event);

  // This ordered frame exposes any leaked or duplicate messages without sleeps.
  server.broadcastMatchCreated({ id: 9 });
  for (const client of [first, second]) {
    assert.deepEqual(await client.next(), { type: "match_created", data: { id: 9 } });
  }
});

test("bad commands return errors and the connection remains usable", { timeout: 5000 }, async (t) => {
  const server = await start(t);
  const client = await server.connect();
  assert.deepEqual(await client.send("{"), { type: "error", message: "Invalid JSON" });
  assert.deepEqual(await client.send({ type: "post" }), { type: "error", message: "Unknown command" });
  for (const matchId of [0, -1, 1.5, "7", null]) {
    assert.deepEqual(await client.send({ type: "subscribe", matchId }), { type: "error", message: "Invalid matchId" });
  }
  assert.deepEqual(await client.send({ type: "subscribe", matchId: 7 }), { type: "subscribed", matchId: 7 });
});

test("upgrade routing and denied protection decisions reject the handshake", { timeout: 5000 }, async (t) => {
  const { url } = await start(t, {
    protect: (req) => ({
      isDenied: () => true,
      reason: { isRateLimit: () => req.url.includes("limited") },
    }),
  });
  for (const [path, status] of [["/wrong", 404], ["", 403], ["?limited", 429]]) {
    const socket = new WebSocket(url + path);
    await assert.rejects(once(socket, "open"), new RegExp("Unexpected server response: " + status));
  }
});
