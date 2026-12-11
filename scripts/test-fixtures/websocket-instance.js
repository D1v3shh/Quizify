const http = require("node:http");
const { attachWebSocketServer } = require("../../server/websocketHub");

const server = http.createServer((_request, response) => {
  response.writeHead(404);
  response.end();
});

attachWebSocketServer(server);
server.listen(0, "127.0.0.1", () => {
  process.stdout.write(`READY ${server.address().port}\n`);
});

process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});
