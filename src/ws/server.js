import { WebSocket, WebSocketServer } from "ws";

function sendJson(socket, payload) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
}

function broadcast(clients, payload) {
  if (!clients?.size) return;
  const message = JSON.stringify(payload);
  for (const client of clients) {
    if (client.readyState === WebSocket.OPEN) client.send(message);
  }
}

export function attachWebSocketServer(server, protection) {
  const wss = new WebSocketServer({
    noServer: true,
    path: "/ws",
    maxPayload: 1024 * 1024,
  });
  const subscribers = new Map();

  server.on("upgrade", async (req, socket, head) => {
    // A client can disconnect while the upgrade decision is pending.
    const onError = () => socket.destroy();
    socket.on("error", onError);
    const reject = (status) =>
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);

    if (req.url.split("?")[0] !== "/ws") return reject("404 Not Found");
    try {
      const decision = await protection.protect(req);
      if (decision.isDenied()) {
        return reject(decision.reason.isRateLimit() ? "429 Too Many Requests" : "403 Forbidden");
      }
    } catch (error) {
      console.error("WS upgrade protection error", error);
      return reject("500 Internal Server Error");
    }

    if (socket.destroyed) return;
    socket.removeListener("error", onError);
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  wss.on("connection", (socket) => {
    const subscriptions = new Set();
    function unsubscribe(matchId) {
      const clients = subscribers.get(matchId);
      clients?.delete(socket);
      if (clients?.size === 0) subscribers.delete(matchId);
      subscriptions.delete(matchId);
    }

    socket.isAlive = true;
    socket.on("pong", () => { socket.isAlive = true; });
    socket.on("error", () => socket.terminate());
    socket.on("close", () => {
      for (const id of subscriptions) unsubscribe(id);
    });
    socket.on("message", (data) => {
      let command;
      try {
        command = JSON.parse(data.toString());
      } catch {
        return sendJson(socket, { type: "error", message: "Invalid JSON" });
      }

      const { type, matchId } = command ?? {};
      if (type !== "subscribe" && type !== "unsubscribe") {
        return sendJson(socket, { type: "error", message: "Unknown command" });
      }
      if (!Number.isSafeInteger(matchId) || matchId <= 0) {
        return sendJson(socket, { type: "error", message: "Invalid matchId" });
      }

      if (type === "subscribe") {
        if (!subscribers.has(matchId)) subscribers.set(matchId, new Set());
        subscribers.get(matchId).add(socket);
        subscriptions.add(matchId);
        sendJson(socket, { type: "subscribed", matchId });
      } else {
        unsubscribe(matchId);
        sendJson(socket, { type: "unsubscribed", matchId });
      }
    });
    sendJson(socket, { type: "welcome" });
  });

  const interval = setInterval(() => {
    for (const socket of wss.clients) {
      if (!socket.isAlive) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, 30_000);

  server.once("close", () => wss.close());
  wss.once("close", () => clearInterval(interval));

  return {
    broadcastMatchCreated(match) {
      broadcast(wss.clients, { type: "match_created", data: match });
    },
    broadcastCommentary(matchId, comment) {
      broadcast(subscribers.get(matchId), { type: "commentary", data: comment });
    },
  };
}
