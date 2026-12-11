require("./loadEnv");

const path = require("node:path");
const http = require("node:http");
const express = require("express");
const { assertServerConfiguration } = require("./config");
const { handleApi } = require("./api");
const { attachWebSocketServer } = require("./websocketHub");

assertServerConfiguration();

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.text({ type: "text/csv", limit: "2mb" }));
app.all("/api/*", (request, response) => {
  handleApi(request, response);
});
app.use("/api", (_request, response) => {
  response.status(404).json({ error: "API endpoint not found." });
});

const clientDist = path.join(__dirname, "..", "client", "dist");
app.use(express.static(clientDist));
app.get("*", (_request, response) => {
  response.sendFile(path.join(clientDist, "index.html"));
});

const server = http.createServer(app);
attachWebSocketServer(server);
const port = Number(process.env.PORT || 3000);
server.listen(port, () => {
  const appEnvironment = process.env.APP_ENV || process.env.NODE_ENV || "development";
  console.log(`Quizify ${appEnvironment} server listening on port ${port}`);
});
