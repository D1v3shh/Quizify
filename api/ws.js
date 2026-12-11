require("../server/loadEnv");

const http = require("node:http");
const { attachWebSocketServer } = require("../server/websocketHub");

const server = http.createServer((_request, response) => {
  response.writeHead(404, { "Content-Type": "application/json" });
  response.end(JSON.stringify({ error: "Not found." }));
});

attachWebSocketServer(server);

module.exports = server;
