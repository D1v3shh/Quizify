const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const path = require("node:path");
const { test } = require("node:test");
const WebSocket = require("ws");
const redis = require("../server/redisClient");

const testUrl = process.env.UPSTASH_REDIS_TEST_REST_URL;
const testToken = process.env.UPSTASH_REDIS_TEST_REST_TOKEN;
const fixture = path.join(__dirname, "..", "scripts", "test-fixtures", "websocket-instance.js");
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function startInstance() {
  const child = spawn(process.execPath, [fixture], {
    env: {
      APP_ENV: "test",
      NODE_ENV: "test",
      SUPABASE_URL: "https://supabase.test",
      SUPABASE_SECRET_KEY: "test-only-secret-key",
      UPSTASH_REDIS_REST_URL: testUrl,
      UPSTASH_REDIS_REST_TOKEN: testToken,
      QUIZIFY_ADMIN_PASSWORD: "test-only-host-password",
      QUIZIFY_SESSION_SECRET: "test-only-session-secret-that-is-long-enough",
    },
    stdio: ["ignore", "pipe", "ignore"],
  });

  return new Promise((resolve, reject) => {
    let output = "";
    const timeout = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("WebSocket test instance did not start."));
    }, 5000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/READY (\d+)\n/);
      if (!match) return;
      clearTimeout(timeout);
      resolve({ child, port: Number(match[1]) });
    });
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", () => {
      if (output.includes("READY ")) return;
      clearTimeout(timeout);
      reject(new Error("WebSocket test instance exited before starting."));
    });
  });
}

async function stopInstance(instance) {
  if (!instance || instance.child.exitCode !== null) return;
  const exit = new Promise((resolve) => instance.child.once("exit", resolve));
  instance.child.kill("SIGTERM");
  const timeout = setTimeout(() => instance.child.kill("SIGKILL"), 3000);
  await exit;
  clearTimeout(timeout);
}

function connect(port) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/ws`);
  return new Promise((resolve, reject) => {
    socket.once("open", () => resolve(socket));
    socket.once("error", reject);
  });
}

function waitForMessage(socket, predicate, label) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      socket.off("message", onMessage);
      socket.off("close", onClose);
    };
    const onMessage = (raw) => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch (error) {
        cleanup();
        reject(new Error(`Invalid JSON while waiting for ${label}.`, { cause: error }));
        return;
      }
      if (!predicate(message)) return;
      cleanup();
      resolve(message);
    };
    const onClose = () => {
      cleanup();
      reject(new Error(`WebSocket closed before ${label}.`));
    };
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for ${label}.`));
    }, 5000);
    socket.on("message", onMessage);
    socket.once("close", onClose);
  });
}

function sendEvent(socket, event, payload = {}) {
  const requestId = crypto.randomUUID();
  const ack = waitForMessage(
    socket,
    (message) => message.type === "ack" && message.requestId === requestId,
    `${event} acknowledgement`
  );
  socket.send(JSON.stringify({ type: "event", event, payload, requestId }));
  return ack.then((message) => message.response);
}

async function restoreSession(socket, token) {
  const requestId = crypto.randomUUID();
  const ack = waitForMessage(
    socket,
    (message) => message.type === "ack" && message.requestId === requestId,
    "session restoration acknowledgement"
  );
  const restored = waitForMessage(
    socket,
    (message) => message.type === "event" && message.event === "session:restored",
    "restored game state"
  );
  socket.send(JSON.stringify({ type: "resume", requestId, token }));
  const [ackMessage, restoredMessage] = await Promise.all([ack, restored]);
  return { ack: ackMessage.response, state: restoredMessage.payload };
}

function closeSocket(socket) {
  if (!socket || socket.readyState === WebSocket.CLOSED) return Promise.resolve();
  return new Promise((resolve) => {
    socket.once("close", resolve);
    if (socket.readyState === WebSocket.CONNECTING) socket.terminate();
    else socket.close();
  });
}

test(
  "separate WebSocket instances share lobby, questions, answers, and reconnect state",
  { skip: !testUrl || !testToken },
  async () => {
    const previousUrl = process.env.UPSTASH_REDIS_REST_URL;
    const previousToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    process.env.UPSTASH_REDIS_REST_URL = testUrl;
    process.env.UPSTASH_REDIS_REST_TOKEN = testToken;

    let firstInstance;
    let secondInstance;
    let restartedInstance;
    let hostSocket;
    let hostResumeSocket;
    const players = [];
    const playerResumeSockets = [];
    const cleanupKeys = [];

    try {
      firstInstance = await startInstance();
      secondInstance = await startInstance();
      hostSocket = await connect(firstInstance.port);
      players.push(await connect(secondInstance.port), await connect(secondInstance.port));
      await delay(250);

      const created = await sendEvent(hostSocket, "host:create", {
        quiz: {
          title: "Cross-instance integration quiz",
          questions: [{
            text: "Choose the correct answer",
            answers: ["Correct", "Incorrect"],
            correctIndex: 0,
            timeLimit: 20,
          }],
        },
      });
      assert.equal(created.ok, true);
      assert.match(created.pin, /^\d{6}$/);
      const hostToken = created.session.token;
      const playerTokens = [];
      cleanupKeys.push(`pin:${created.pin}`, `game:${created.pin}`);

      const lobbyUpdate = waitForMessage(
        hostSocket,
        (message) =>
          message.type === "event" &&
          message.event === "lobby:update" &&
          message.payload.players.length === players.length,
        "cross-instance lobby update"
      );
      const joins = await Promise.all(players.map((socket, index) =>
        sendEvent(socket, "player:join", {
          pin: created.pin,
          name: `Cross-player-${index + 1}`,
        })
      ));
      assert.ok(joins.every((join) => join.ok));
      for (const join of joins) {
        playerTokens.push(join.session.token);
        cleanupKeys.push(
          `session:${crypto.createHash("sha256").update(join.session.token).digest("hex")}`
        );
      }
      await lobbyUpdate;

      const hostQuestion = waitForMessage(
        hostSocket,
        (message) => message.type === "event" && message.event === "question:show",
        "host question"
      );
      const playerQuestions = players.map((socket) => waitForMessage(
        socket,
        (message) => message.type === "event" && message.event === "question:show",
        "player question"
      ));
      assert.equal((await sendEvent(hostSocket, "host:next")).ok, true);
      await Promise.all([hostQuestion, ...playerQuestions]);

      const answerCount = waitForMessage(
        hostSocket,
        (message) =>
          message.type === "event" &&
          message.event === "answers:count" &&
          message.payload.answered === players.length,
        "cross-instance answer count"
      );
      const answers = await Promise.all(players.map((socket) =>
        sendEvent(socket, "player:answer", { answerIndex: 0 })
      ));
      assert.ok(answers.every((answer) => answer.ok));
      await answerCount;

      const questionResults = waitForMessage(
        hostSocket,
        (message) => message.type === "event" && message.event === "question:results",
        "host answer results"
      );
      const playerResults = players.map((socket) => waitForMessage(
        socket,
        (message) => message.type === "event" && message.event === "player:result",
        "player answer result"
      ));
      assert.equal((await sendEvent(hostSocket, "host:endQuestion")).ok, true);
      const [hostResult, ...individualResults] = await Promise.all([
        questionResults,
        ...playerResults,
      ]);
      assert.equal(hostResult.payload.correctIndex, 0);
      assert.ok(individualResults.every((result) => result.payload.correct));
      assert.ok(hostResult.payload.leaderboard.every((player) => player.score > 0));

      const playerToken = playerTokens[0];
      await closeSocket(players[0]);
      playerResumeSockets.push(await connect(firstInstance.port));
      const playerRestored = await restoreSession(playerResumeSockets[0], playerToken);
      assert.equal(playerRestored.ack.ok, true);
      assert.equal(playerRestored.state.phase, "result");
      assert.ok(playerRestored.state.score > 0);

      const hostTokenHash = crypto.createHash("sha256").update(hostToken).digest("hex");
      cleanupKeys.push(`session:${hostTokenHash}`);
      await closeSocket(playerResumeSockets[0]);
      await closeSocket(hostSocket);
      hostSocket = null;
      await stopInstance(firstInstance);
      firstInstance = null;

      restartedInstance = await startInstance();
      hostResumeSocket = await connect(restartedInstance.port);
      const hostRestored = await restoreSession(hostResumeSocket, hostToken);
      assert.equal(hostRestored.ack.ok, true);
      assert.equal(hostRestored.state.phase, "reveal");
      assert.equal(hostRestored.state.players.length, players.length);
    } finally {
      await Promise.all([
        ...players.map(closeSocket),
        ...playerResumeSockets.map(closeSocket),
        closeSocket(hostSocket),
        closeSocket(hostResumeSocket),
      ]);
      await Promise.all([
        stopInstance(firstInstance),
        stopInstance(secondInstance),
        stopInstance(restartedInstance),
      ]);
      if (cleanupKeys.length > 0) await redis.command("DEL", ...cleanupKeys);
      if (previousUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
      else process.env.UPSTASH_REDIS_REST_URL = previousUrl;
      if (previousToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
      else process.env.UPSTASH_REDIS_REST_TOKEN = previousToken;
    }
  }
);
