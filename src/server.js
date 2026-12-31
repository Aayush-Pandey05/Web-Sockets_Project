import http from "node:http";
import express from "express";
import { matchRouter } from "./routes/matches.js";
import { commentaryRouter } from "./routes/commentary.js";
import { attachWebSocketServer } from "./ws/server.js";

export function createServer(httpProtection, wsProtection) {
  const app = express();
  const server = http.createServer(app);

  app.use(express.json());
  app.get("/", (req, res) => {
    res.json({ message: "Express server is running." });
  });
  app.use(httpProtection);
  app.use("/matches", matchRouter);
  app.use("/matches/:id/commentary", commentaryRouter);

  Object.assign(app.locals, attachWebSocketServer(server, wsProtection));
  return server;
}
