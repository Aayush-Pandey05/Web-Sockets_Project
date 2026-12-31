import { on } from "node:events";
import { pathToFileURL } from "node:url";
import WebSocket from "ws";

export async function broadcastExample(baseUrl) {
  const signal = AbortSignal.timeout(15_000);
  const url = new URL("/ws", baseUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(url, { handshakeTimeout: 10_000 });
  // Listen before the POST. The socket frame can beat the HTTP response.
  const frames = on(socket, "message", { signal, close: ["close"] });

  async function receive(type, matches = () => true) {
    for (;;) {
      const { done, value } = await frames.next();
      if (done) throw new Error("Socket closed while waiting for " + type);
      const frame = JSON.parse(value[0].toString());
      if (frame.type === "error") throw new Error(frame.message);
      if (frame.type === type && matches(frame)) return frame;
    }
  }

  async function post(path, body) {
    const response = await fetch(new URL(path, baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) throw new Error(`${path} returned ${response.status}: ${await response.text()}`);
    return (await response.json()).data;
  }

  try {
    await receive("welcome");
    const now = Date.now();
    const match = await post("/matches", {
      sport: "football",
      homeTeam: "Rovers",
      awayTeam: "United",
      startTime: new Date(now - 12 * 60_000).toISOString(),
      endTime: new Date(now + 93 * 60_000).toISOString(),
    });
    await receive("match_created", (frame) => frame.data.id === match.id);
    socket.send(JSON.stringify({ type: "subscribe", matchId: match.id }));
    await receive("subscribed", (frame) => frame.matchId === match.id);

    const event = await post(`/matches/${match.id}/commentary`, {
      minute: 12,
      sequence: 1,
      period: "1H",
      eventType: "save",
      team: "United",
      message: "United's keeper tips a header over the bar.",
    });
    const frame = await receive("commentary", (frame) => frame.data.id === event.id);
    return { match, event, received: frame.data };
  } finally {
    socket.close();
    await frames.return();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { match, received } = await broadcastExample(process.argv[2] ?? "http://127.0.0.1:8000");
  console.log(`Match #${match.id}: ${match.homeTeam} vs ${match.awayTeam}`);
  console.log(`${received.minute}' ${received.message}`);
}
