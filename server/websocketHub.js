const crypto = require("crypto");
const { WebSocketServer, WebSocket } = require("ws");
const { sameOrigin } = require("./api");
const { getClientIp } = require("./clientIp");
const { configurationIssues } = require("./config");
const sampleQuiz = require("./sampleQuiz");
const { normalizeQuizContent, store } = require("./quizStore");
const { resultsStore } = require("./resultsStore");
const redis = require("./redisClient");
const stateStore = require("./gameStateStore");

const EVENT_STREAM = "quiz:events";
const STREAM_MAX_LENGTH = 10000;
const INSTANCE_ID = crypto.randomUUID();
const connections = new Map();
let streamCursor;
let polling = false;
let pollTimer;

const PRESENCE_DISCONNECT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`;

function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function newToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function requestKey(namespace, tokenHash, requestId) {
  return stateStore.requestKey(namespace, tokenHash, requestId);
}

function send(socket, value) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value));
}

function ack(socket, requestId, response) {
  send(socket, { type: "ack", requestId, response });
}

function emitToLocalConnections(event, payload, pin, targetPlayerId, targetRole) {
  for (const [socket, connection] of connections) {
    if (!connection.session || connection.session.pin !== pin) continue;
    if (targetPlayerId && connection.session.principalId !== targetPlayerId) continue;
    if (targetRole && connection.session.role !== targetRole) continue;
    send(socket, { type: "event", event, payload });
  }
}

async function broadcast(pin, event, payload, targetPlayerId, targetRole) {
  const message = {
    source: INSTANCE_ID,
    pin,
    event,
    payload,
    ...(targetPlayerId ? { targetPlayerId } : {}),
    ...(targetRole ? { targetRole } : {}),
  };
  await redis.command(
    "XADD", EVENT_STREAM, "MAXLEN", "~", STREAM_MAX_LENGTH, "*",
    "data", JSON.stringify(message)
  );
  emitToLocalConnections(event, payload, pin, targetPlayerId, targetRole);
}

function eventMessageFromEntry(entry) {
  const fields = entry[1];
  for (let index = 0; index < fields.length; index += 2) {
    if (fields[index] === "data") return JSON.parse(fields[index + 1]);
  }
  return null;
}

async function readStream() {
  if (!streamCursor) {
    const newest = await redis.command("XREVRANGE", EVENT_STREAM, "+", "-", "COUNT", 1);
    streamCursor = newest?.[0]?.[0] || "0-0";
  }
  const streams = await redis.command(
    "XREAD", "COUNT", 100, "STREAMS", EVENT_STREAM, streamCursor
  );
  if (!streams) return;
  for (const [, entries] of streams) {
    for (const entry of entries) {
      streamCursor = entry[0];
      const message = eventMessageFromEntry(entry);
      if (message && message.source !== INSTANCE_ID) {
        emitToLocalConnections(
          message.event,
          message.payload,
          message.pin,
          message.targetPlayerId,
          message.targetRole
        );
      }
    }
  }
}

function scheduleStreamPoll() {
  if (polling || connections.size === 0) return;
  polling = true;
  const poll = async () => {
    try {
      await readStream();
    } catch (error) {
      console.error("Redis event stream poll failed:", error.message);
    } finally {
      if (connections.size > 0) {
        pollTimer = setTimeout(poll, 150);
      } else {
        polling = false;
      }
    }
  };
  pollTimer = setTimeout(poll, 0);
}

function playerList(game) {
  return game.playerOrder.map((id) => ({
    name: game.players[id].name,
    score: game.players[id].score,
  }));
}

function publicQuestion(game) {
  if (game.questionIndex < 0 || !game.questions[game.questionIndex]) return null;
  const question = game.questions[game.questionIndex];
  return {
    index: game.questionIndex,
    total: game.questions.length,
    text: question.text,
    answers: question.answers,
    timeLimit: question.timeLimit,
  };
}

function publicResults(game) {
  if (!game.lastResults) return null;
  return {
    correctIndex: game.lastResults.correctIndex,
    distribution: game.lastResults.distribution,
    leaderboard: game.lastResults.leaderboard.map(({ name, score }) => ({ name, score })),
  };
}

function leaderboard(game) {
  return Object.values(game.players)
    .map(({ name, score }) => ({ name, score }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

function buildRestoreState(game, session) {
  const question = publicQuestion(game);
  let phase = game.state;
  let result = null;
  if (session.role === "player") {
    const answered = game.answers[session.principalId];
    if (game.state === "question" && answered) phase = "answered";
    if (game.state === "reveal") {
      phase = "result";
      result = game.lastResults?.playerResults?.[session.principalId] || null;
    }
  }
  const secondsLeft = question
    ? Math.max(0, Math.ceil(question.timeLimit - (Date.now() - game.questionStartedAt) / 1000))
    : 0;
  const player = session.role === "player" ? game.players[session.principalId] : null;
  return {
    role: session.role,
    pin: game.pin,
    title: game.title,
    name: session.name || "",
    phase,
    question,
    secondsLeft,
    players: playerList(game),
    answers: Object.keys(game.answers || {}).length,
    total: game.playerOrder.length,
    results: session.role === "host" ? publicResults(game) : undefined,
    result,
    score: player?.score,
    streak: player?.streak,
    leaderboard: game.finalLeaderboard?.map(({ name, score }) => ({ name, score })),
  };
}

async function setPresence(session, connectionId) {
  await redis.command(
    "SET",
    `presence:${session.pin}:${session.principalId}`,
    `${INSTANCE_ID}:${connectionId}`,
    "EX",
    90
  );
}

async function resume(socket, connection, requestId, token) {
  if (typeof token !== "string" || token.length > 128) {
    ack(socket, requestId, { ok: false, error: "Invalid reconnection token." });
    return;
  }
  const tokenHash = hash(token);
  const rawSession = await redis.command("GET", `session:${tokenHash}`);
  if (!rawSession) {
    send(socket, { type: "event", event: "game:aborted", payload: { reason: "Your game session expired. Join again with the game PIN." } });
    ack(socket, requestId, { ok: false, error: "Session expired." });
    return;
  }
  const session = JSON.parse(rawSession);
  const game = await stateStore.getGame(session.pin);
  if (!game) {
    send(socket, { type: "event", event: "game:aborted", payload: { reason: "This game has expired." } });
    ack(socket, requestId, { ok: false, error: "Game session expired." });
    return;
  }
  if (session.role === "host" && game.hostId !== session.principalId) {
    ack(socket, requestId, { ok: false, error: "Host session is no longer valid." });
    return;
  }
  if (session.role === "player" && !game.players[session.principalId]) {
    ack(socket, requestId, { ok: false, error: "Player session is no longer valid." });
    return;
  }

  connection.session = { ...session, tokenHash };
  connection.token = token;
  connection.connectionId = crypto.randomUUID();
  await setPresence(connection.session, connection.connectionId);
  await redis.command("EXPIRE", `session:${tokenHash}`, stateStore.GAME_TTL_SECONDS);
  await redis.command("EXPIRE", stateStore.gameKey(game.pin), stateStore.GAME_TTL_SECONDS);
  ack(socket, requestId, { ok: true });
  send(socket, { type: "event", event: "session:restored", payload: buildRestoreState(game, session) });
  if (session.role === "host" && game.state === "lobby") {
    await broadcast(game.pin, "lobby:update", { players: playerList(game) });
  }
}

async function handleCreate(socket, connection, payload, requestId) {
  const rate = await redis.rateLimit(`rate:game-create:${hash(connection.ip)}`, 8, 60);
  if (!rate.allowed) return { ok: false, error: "Too many games created. Try again in a minute." };

  let quiz;
  if (payload.quizId !== undefined && typeof payload.quizId !== "string") {
    return { ok: false, error: "Quiz ID is invalid." };
  }
  if (typeof payload.quizId === "string") {
    if (
      !payload.quizId.trim() ||
      payload.quizId.length > 200 ||
      /[\u0000-\u001f\u007f]/.test(payload.quizId)
    ) {
      return { ok: false, error: "Quiz ID is invalid." };
    }
    const saved = await store.get(payload.quizId);
    if (!saved) return { ok: false, error: "Saved quiz not found." };
    quiz = { title: saved.title, questions: saved.questions };
  } else {
    quiz = normalizeQuizContent(payload.quiz);
    if (!quiz) quiz = sampleQuiz;
  }

  const token = newToken();
  const tokenHash = hash(token);
  const hostId = crypto.randomUUID();
  const session = { role: "host", pin: "", principalId: hostId, name: "", tokenHash };
  const pin = () => String(crypto.randomInt(100000, 1000000));
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const gamePin = pin();
    const game = {
      pin: gamePin,
      title: quiz.title,
      questions: quiz.questions,
      state: "lobby",
      questionIndex: -1,
      questionStartedAt: null,
      players: {},
      playerOrder: [],
      answers: {},
      hostId,
      createdAt: Date.now(),
    };
    session.pin = gamePin;
    const response = {
      ok: true,
      pin: gamePin,
      title: quiz.title,
      total: quiz.questions.length,
      session: { role: "host", token, principalId: hostId },
    };
    const created = await stateStore.createGame({
      pin: gamePin,
      game,
      session,
      response,
      requestId,
      requestScope: hash(connection.ip),
    });
    if (created.collision) continue;
    if (!created.ok) return created;
    const returnedToken = created.session?.token || token;
    const returnedTokenHash = hash(returnedToken);
    const storedSession = await redis.command("GET", `session:${returnedTokenHash}`);
    if (!storedSession) return { ok: false, error: "Could not initialize host session." };
    connection.session = { ...JSON.parse(storedSession), tokenHash: returnedTokenHash };
    connection.token = returnedToken;
    connection.connectionId = crypto.randomUUID();
    await setPresence(connection.session, connection.connectionId);
    return created;
  }
  return { ok: false, error: "Could not allocate a game PIN. Please try again." };
}

async function handleJoin(socket, connection, payload, requestId) {
  const pin = String(payload.pin || "").trim();
  const name = String(payload.name || "").trim();
  if (!/^\d{6}$/.test(pin)) return { ok: false, error: "Enter a valid 6-digit PIN." };
  if (!name || name.length > 20) return { ok: false, error: "Name must be between 1 and 20 characters." };
  const rate = await redis.rateLimit(`rate:game-join:${hash(connection.ip)}`, 30, 60);
  if (!rate.allowed) return { ok: false, error: "Too many join attempts. Try again in a minute." };

  const token = newToken();
  const tokenHash = hash(token);
  const principalId = crypto.randomUUID();
  const session = { role: "player", pin, principalId, name, tokenHash };
  const player = { id: principalId, name, score: 0, streak: 0 };
  const response = {
    ok: true,
    pin,
    title: "",
    session: { role: "player", token, principalId, name },
  };
  const game = await stateStore.getGame(pin);
  if (game) response.title = game.title;
  const joined = await stateStore.joinGame({
    pin,
    name,
    player,
    session,
    response,
    requestId,
    requestScope: hash(connection.ip),
  });
  if (!joined.ok) return joined;
  const returnedToken = joined.session?.token || token;
  const returnedTokenHash = hash(returnedToken);
  const storedSession = await redis.command("GET", `session:${returnedTokenHash}`);
  if (!storedSession) return { ok: false, error: "Could not initialize player session." };
  connection.session = { ...JSON.parse(storedSession), tokenHash: returnedTokenHash };
  connection.token = returnedToken;
  connection.connectionId = crypto.randomUUID();
  await setPresence(connection.session, connection.connectionId);
  const updated = await stateStore.getGame(joined.pin);
  if (!updated) return { ok: false, error: "Game not found." };
  await broadcast(joined.pin, "lobby:update", { players: playerList(updated) });
  return joined;
}

async function handleNext(connection, requestId) {
  const session = connection.session;
  const game = await stateStore.getGame(session.pin);
  if (!game) return { ok: false, error: "Game not found." };
  if (game.hostId !== session.principalId) return { ok: false, error: "Not authorized." };
  const scores = leaderboard(game);
  const resultId = crypto.randomUUID();
  const advanced = await stateStore.advanceQuestion({
    pin: session.pin,
    startedAt: Date.now(),
    finalLeaderboard: scores,
    resultId,
    endedAt: new Date().toISOString(),
    tokenHash: session.tokenHash,
    requestId,
  });
  if (!advanced.ok) return advanced;
  if (advanced.ended) {
    try {
      if (!game.resultsSaved) {
        await resultsStore.save({
          id: advanced.resultId,
          quizTitle: game.title,
          standings: advanced.leaderboard,
          playerCount: game.playerOrder.length,
          playedAt: advanced.playedAt,
        });
        await stateStore.markResultsSaved(session.pin);
      }
    } catch (error) {
      console.error(
        "Could not save final game results:",
        error.code || "UNEXPECTED_ERROR",
        error.message
      );
      return { ok: false, error: "The game ended, but its results could not be saved. Check Supabase configuration." };
    }
    const finalEvent = {
      leaderboard: advanced.leaderboard.map(({ name, score }) => ({ name, score })),
      resultsSaved: true,
    };
    await broadcast(session.pin, "game:ended", finalEvent);
    return { ...advanced, ...finalEvent };
  }
  await broadcast(session.pin, "question:show", advanced.question);
  return advanced;
}

async function handleEndQuestion(connection, requestId) {
  const session = connection.session;
  const game = await stateStore.getGame(session.pin);
  if (!game || game.hostId !== session.principalId) {
    return { ok: false, error: "Not authorized." };
  }
  const scored = await stateStore.scoreQuestion({
    pin: session.pin,
    tokenHash: session.tokenHash,
    requestId,
  });
  if (!scored.ok) return scored;
  const result = scored.results;
  const publicResult = {
    correctIndex: result.correctIndex,
    distribution: result.distribution,
    leaderboard: result.leaderboard.map(({ name, score }) => ({ name, score })),
  };
  await broadcast(session.pin, "question:results", publicResult);
  for (const [playerId, playerResult] of Object.entries(result.playerResults)) {
    await broadcast(session.pin, "player:result", playerResult, playerId);
  }
  return { ok: true };
}

async function handleAnswer(connection, payload, requestId) {
  const session = connection.session;
  if (session.role !== "player") return { ok: false, error: "Player session required." };
  if (!Number.isInteger(payload.answerIndex)) return { ok: false, error: "Answer index must be an integer." };
  const answer = await stateStore.submitAnswer({
    pin: session.pin,
    playerId: session.principalId,
    answerIndex: payload.answerIndex,
    answeredAt: Date.now(),
    tokenHash: session.tokenHash,
    requestId,
  });
  if (!answer.ok) return answer;
  await broadcast(session.pin, "answers:count", {
    answered: answer.answered,
    total: answer.total,
  }, undefined, "host");
  if (answer.allIn) await broadcast(session.pin, "answers:allIn", {}, undefined, "host");
  return { ok: true };
}

async function handleEvent(socket, connection, message) {
  const { event, payload = {}, requestId } = message;
  if (
    typeof event !== "string" ||
    typeof requestId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,80}$/.test(requestId)
  ) {
    ack(socket, requestId, { ok: false, error: "Event name and request ID are required." });
    return;
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    ack(socket, requestId, { ok: false, error: "Event payload must be an object." });
    return;
  }

  try {
    let response;
    if (event === "host:create") {
      response = await handleCreate(socket, connection, payload, requestId);
      if (response.ok && !response.replayed) {
        await broadcast(response.pin, "lobby:update", { players: [] });
      }
    } else if (event === "player:join") {
      response = await handleJoin(socket, connection, payload, requestId);
    } else {
      if (!connection.session) {
        return ack(socket, requestId, { ok: false, error: "Resume a host or player session before sending game events." });
      }
      if (event === "host:next") {
        if (connection.session.role !== "host") response = { ok: false, error: "Host session required." };
        else response = await handleNext(connection, requestId);
      } else if (event === "host:endQuestion") {
        if (connection.session.role !== "host") response = { ok: false, error: "Host session required." };
        else response = await handleEndQuestion(connection, requestId);
      } else if (event === "player:answer") {
        response = await handleAnswer(connection, payload, requestId);
      } else {
        response = { ok: false, error: "Unknown event." };
      }
    }
    ack(socket, requestId, response);
  } catch (error) {
    console.error(
      `Realtime event "${event}" failed:`,
      error.code || "UNEXPECTED_ERROR",
      error.message
    );
    ack(socket, requestId, {
      ok: false,
      error: error.code?.startsWith("REDIS_") || error.code?.startsWith("STORAGE_")
        ? "Realtime storage is unavailable. Try reconnecting."
        : "The server could not process this event.",
    });
  }
}

async function handleMessage(socket, connection, raw) {
  let message;
  try {
    message = JSON.parse(raw.toString("utf8"));
  } catch {
    send(socket, { type: "error", error: "Message must be valid JSON." });
    return;
  }
  if (!message || typeof message !== "object") {
    send(socket, { type: "error", error: "Invalid protocol message." });
    return;
  }
  if (message.type === "resume") {
    try {
      await resume(socket, connection, message.requestId, message.token);
    } catch (error) {
      console.error(
        "Session restoration failed:",
        error.code || "UNEXPECTED_ERROR",
        error.message
      );
      ack(socket, message.requestId, { ok: false, error: "Could not restore the game session." });
    }
    return;
  }
  if (message.type === "ping") {
    if (connection.session) {
      const session = connection.session;
      await Promise.all([
        setPresence(session, connection.connectionId),
        redis.command("EXPIRE", `session:${session.tokenHash}`, stateStore.GAME_TTL_SECONDS),
        redis.command("EXPIRE", stateStore.gameKey(session.pin), stateStore.GAME_TTL_SECONDS),
      ]);
    }
    send(socket, { type: "pong" });
    return;
  }
  if (message.type !== "event") {
    send(socket, { type: "error", error: "Unknown protocol message type." });
    return;
  }
  await handleEvent(socket, connection, message);
}

function attachWebSocketServer(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname !== "/api/ws") {
      socket.destroy();
      return;
    }
    if (!sameOrigin(request)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const issues = configurationIssues();
    if (issues.length > 0) {
      const body = JSON.stringify({
        error: `Server configuration is incomplete: ${issues.join(", ")}.`,
      });
      socket.end(
        `HTTP/1.1 503 Service Unavailable\r\n` +
          "Connection: close\r\n" +
          "Content-Type: application/json\r\n" +
          `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`
      );
      return;
    }
    wss.handleUpgrade(request, socket, head, (webSocket) => {
      wss.emit("connection", webSocket, request);
    });
  });

  wss.on("connection", (socket, request) => {
    const connection = {
      ip: getClientIp(request.headers, request.socket.remoteAddress),
    };
    connections.set(socket, connection);
    scheduleStreamPoll();

    socket.on("message", (raw) => {
      handleMessage(socket, connection, raw).catch((error) => {
        console.error(
          "WebSocket request failed:",
          error.code || "UNEXPECTED_ERROR",
          error.message
        );
        send(socket, { type: "error", error: "The server could not process this message." });
      });
    });

    socket.on("close", () => {
      connections.delete(socket);
      if (pollTimer && connections.size === 0) {
        clearTimeout(pollTimer);
        pollTimer = null;
        polling = false;
      }
      if (connection.session && connection.connectionId) {
        redis.evaluate(
          PRESENCE_DISCONNECT,
          [`presence:${connection.session.pin}:${connection.session.principalId}`],
          [`${INSTANCE_ID}:${connection.connectionId}`]
        ).catch((error) => console.error("Could not clear WebSocket presence:", error.message));
      }
    });

    socket.on("error", (error) => {
      console.error("WebSocket transport error:", error.message);
    });
  });

  return wss;
}

module.exports = { attachWebSocketServer };
