import { securityMiddleware, wsArcjet } from "./arcjet.js";
import { createServer } from "./server.js";

const PORT = process.env.PORT || 8000;
const HOST = process.env.HOST || "0.0.0.0";
const server = createServer(securityMiddleware(), wsArcjet);

server.listen(PORT, HOST, () => {
  const host = HOST === "0.0.0.0" ? "localhost" : HOST;
  console.log(`Server is running on http://${host}:${PORT}`);
  console.log(`WebSocket server is running on ws://${host}:${PORT}/ws`);
});
