const assert = require("node:assert/strict");
const http = require("node:http");
const { afterEach, beforeEach, test } = require("node:test");
const WebSocket = require("ws");
const { handleApi } = require("../server/api");
const { createAdminCookie } = require("../server/adminAuth");
const { configurationIssues } = require("../server/config");
const redis = require("../server/redisClient");
const { attachWebSocketServer } = require("../server/websocketHub");

const originalFetch = global.fetch;
const originalRedis = {
  command: redis.command,
  evaluate: redis.evaluate,
  rateLimit: redis.rateLimit,
};
const originalEnvironment = {
  SUPABASE_URL: process.env.SUPABASE_URL,
  SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  REDIS_URL: process.env.REDIS_URL,
  UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
  UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
  APP_ENV: process.env.APP_ENV,
  NODE_ENV: process.env.NODE_ENV,
  QUIZIFY_ADMIN_PASSWORD: process.env.QUIZIFY_ADMIN_PASSWORD,
  QUIZIFY_SESSION_SECRET: process.env.QUIZIFY_SESSION_SECRET,
  QUIZAWS_ADMIN_PASSWORD: process.env.QUIZAWS_ADMIN_PASSWORD,
  QUIZAWS_SESSION_SECRET: process.env.QUIZAWS_SESSION_SECRET,
};

function response(status, data) {
  return new Response(data === null ? "" : JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeRequest({ url, method = "GET", headers = {}, body } = {}) {
  const result = {
    statusCode: 0,
    headers: {},
    body: "",
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    end(value = "") {
      this.body = value;
    },
  };
  const request = {
    url,
    method,
    headers: { host: "quizify.test", ...headers },
    body,
    socket: { remoteAddress: "127.0.0.1" },
  };
  return { request, result };
}

async function callApiRaw(options) {
  const { request, result } = makeRequest(options);
  await handleApi(request, result);
  return {
    status: result.statusCode,
    headers: result.headers,
    body: result.body,
  };
}

async function callApi(options) {
  const result = await callApiRaw(options);
  return {
    ...result,
    body: result.body ? JSON.parse(result.body) : null,
  };
}

beforeEach(() => {
  process.env.SUPABASE_URL = "https://supabase.test";
  process.env.SUPABASE_SECRET_KEY = "server-only-test-key";
  process.env.REDIS_URL = "rediss://default:password@redis.test:6379";
  process.env.UPSTASH_REDIS_REST_URL = "https://redis.test";
  process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
  process.env.APP_ENV = "development";
  process.env.NODE_ENV = "development";
  process.env.QUIZIFY_ADMIN_PASSWORD = "correct horse battery staple";
  process.env.QUIZIFY_SESSION_SECRET = "test-secret-with-at-least-thirty-two-characters";
  redis.rateLimit = async () => ({ allowed: true, remaining: 4 });
  global.fetch = async (input, options = {}) => {
    const url = new URL(
      typeof input === "string" || input instanceof URL ? input : input.url
    );
    const method = options.method || input.method || "GET";
    const headers = options.headers || input.headers;
    const accept = headers?.get?.("accept") || headers?.Accept || "";
    const respond = (status, data) =>
      response(
        status,
        accept.includes("application/vnd.pgrst.object+json") && Array.isArray(data)
          ? data[0] || null
          : data
      );
    if (url.hostname === "supabase.test") {
      if (method === "POST") {
        const row = JSON.parse(options.body);
        return respond(201, {
          ...row,
          created_at: row.created_at || "2026-01-01T00:00:00.000Z",
          updated_at: row.updated_at || "2026-01-01T00:00:00.000Z",
        });
      }
      if (method === "DELETE") {
        return respond(200, [{ id: url.searchParams.get("id")?.slice(3) }]);
      }
      if (url.pathname.endsWith("/quizzes")) {
        const row = {
          id: url.searchParams.get("id")?.slice(3) || "quiz-legacy-1",
          title: "Stored quiz",
          questions: [{
            text: "One plus one?",
            answers: ["Two", "Three"],
            correctIndex: 0,
            timeLimit: 20,
          }],
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
        };
        return respond(200, [row]);
      }
      if (url.pathname.endsWith("/game_results")) {
        return respond(200, [{
          id: url.searchParams.get("id")?.slice(3) || "result-legacy-1",
          quiz_title: "Stored quiz",
          played_at: "2026-01-01T00:00:00.000Z",
          player_count: 1,
          winner: "Ada",
          standings: [{ rank: 1, name: "Ada", score: 1000 }],
        }]);
      }
      return respond(200, []);
    }
    throw new Error(`Unexpected upstream: ${url.hostname}`);
  };
});

afterEach(() => {
  global.fetch = originalFetch;
  Object.assign(redis, originalRedis);
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("quiz writes require the configured host session and reject cross-origin requests", async () => {
  const unauthorized = await callApi({
    url: "/api/quizzes",
    method: "POST",
    body: { title: "Test", questions: [] },
  });
  assert.equal(unauthorized.status, 401);

  const crossOrigin = await callApi({
    url: "/api/quizzes",
    method: "POST",
    headers: { origin: "https://attacker.test" },
    body: { title: "Test", questions: [] },
  });
  assert.equal(crossOrigin.status, 403);
});

test("server configuration requires Supabase, Upstash REST, and session credentials", async () => {
  delete process.env.UPSTASH_REDIS_REST_URL;
  await assert.rejects(redis.command("GET", "test"), { code: "REDIS_NOT_CONFIGURED" });

  process.env.UPSTASH_REDIS_REST_URL = "http://redis.test";
  assert.ok(configurationIssues().includes("UPSTASH_REDIS_REST_URL"));
  await assert.rejects(redis.command("GET", "test"), { code: "REDIS_CONFIG_INVALID" });
});

test("Upstash REST adapter supports atomic scripts and Redis Streams", async () => {
  const previousFetch = global.fetch;
  const results = [
    7,
    "1-0",
    [["quiz:events", [["1-0", ["data", "event-payload"]]]]],
    [["1-0", ["data", "event-payload"]]],
  ];
  let requestIndex = 0;
  global.fetch = async (input) => {
    const result = results[requestIndex++];
    return response(
      200,
      new URL(input).pathname === "/pipeline" ? [{ result }] : { result }
    );
  };

  try {
    assert.equal(await redis.evaluate("return 7", [], []), 7);
    assert.equal(
      await redis.command(
        "XADD", "quiz:events", "MAXLEN", "~", 100, "*", "data", "event-payload"
      ),
      "1-0"
    );
    assert.deepEqual(
      await redis.command("XREAD", "COUNT", 10, "STREAMS", "quiz:events", "0-0"),
      [["quiz:events", [["1-0", ["data", "event-payload"]]]]]
    );
    assert.deepEqual(
      await redis.command("XREVRANGE", "quiz:events", "+", "-", "COUNT", 1),
      [["1-0", ["data", "event-payload"]]]
    );
  } finally {
    global.fetch = previousFetch;
  }
});

test("host sign-in issues an HttpOnly cookie that authorizes quiz creation", async () => {
  const login = await callApi({
    url: "/api/admin/session",
    method: "POST",
    headers: { origin: "https://quizify.test", "x-forwarded-proto": "https" },
    body: { password: process.env.QUIZIFY_ADMIN_PASSWORD },
  });
  assert.equal(login.status, 200);
  const cookie = login.headers["set-cookie"];
  assert.match(cookie, /HttpOnly/);

  const saved = await callApi({
    url: "/api/quizzes",
    method: "POST",
    headers: { cookie: cookie.split(";")[0] },
    body: {
      title: "Test quiz",
      questions: [{
        text: "One plus one?",
        answers: ["Two", "Three"],
        correctIndex: 0,
        timeLimit: 20,
      }],
    },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.quiz.title, "Test quiz");
  assert.equal(saved.body.quiz.questions.length, 1);
});

test("invalid CSV import returns actionable validation details without writing", async () => {
  const cookie = createAdminCookie().split(";")[0];
  const imported = await callApi({
    url: "/api/quizzes/import",
    method: "POST",
    headers: { cookie },
    body: { title: "Broken", csv: "question,answer1,answer2,correct\nInvalid,Only,,1" },
  });
  assert.equal(imported.status, 400);
  assert.match(imported.body.error, /Could not import/);
  assert.ok(imported.body.warnings.length > 0);
});

test("CSV import rejects malformed headers and invalid row quoting", async () => {
  const cookie = createAdminCookie().split(";")[0];
  const invalidHeader = await callApi({
    url: "/api/quizzes/import",
    method: "POST",
    headers: { cookie },
    body: {
      title: "Bad headers",
      csv: "question,answer1,answer2,answer3,wrong,correct,timeLimit\nQ,A,B,C,D,1,20",
    },
  });
  assert.equal(invalidHeader.status, 400);
  assert.match(invalidHeader.body.error, /Column 5 must be answer4/);

  const malformedQuotes = await callApi({
    url: "/api/quizzes/import",
    method: "POST",
    headers: { cookie },
    body: { title: "Malformed", csv: '"Unclosed question,Yes,No,,,1,20' },
  });
  assert.equal(malformedQuotes.status, 400);
  assert.match(malformedQuotes.body.error, /missing its closing quote/i);
});

test("delete confirms the Supabase row ID and reports missing or invalid IDs", async () => {
  const cookie = createAdminCookie().split(";")[0];
  let deleteRequest;
  global.fetch = async (input, options = {}) => {
    deleteRequest = { url: new URL(input), method: options.method };
    return response(200, [{ id: "quiz-legacy-1" }]);
  };

  const deleted = await callApi({
    url: "/api/quizzes/quiz-legacy-1",
    method: "DELETE",
    headers: { cookie },
  });
  assert.equal(deleted.status, 200);
  assert.equal(deleteRequest.method, "DELETE");
  assert.equal(deleteRequest.url.pathname, "/rest/v1/quizzes");
  assert.equal(deleteRequest.url.searchParams.get("id"), "eq.quiz-legacy-1");

  const deletedResult = await callApi({
    url: "/api/results/result-legacy-1",
    method: "DELETE",
    headers: { cookie },
  });
  assert.equal(deletedResult.status, 200);
  assert.equal(deleteRequest.url.pathname, "/rest/v1/game_results");
  assert.equal(deleteRequest.url.searchParams.get("id"), "eq.result-legacy-1");

  global.fetch = async () => response(200, null);
  const missing = await callApi({
    url: "/api/quizzes/no-such-quiz",
    method: "DELETE",
    headers: { cookie },
  });
  assert.equal(missing.status, 404);
  assert.match(missing.body.error, /not found/i);

  const invalid = await callApi({
    url: "/api/quizzes/%ZZ",
    method: "DELETE",
    headers: { cookie },
  });
  assert.equal(invalid.status, 400);
  assert.match(invalid.body.error, /ID is invalid/i);
});

test("Supabase delete failures return an API error rather than success", async () => {
  const cookie = createAdminCookie().split(";")[0];
  global.fetch = async () =>
    response(500, { code: "XX000", message: "database unavailable" });

  const deleted = await callApi({
    url: "/api/results/result-legacy-1",
    method: "DELETE",
    headers: { cookie },
  });
  assert.equal(deleted.status, 503);
  assert.match(deleted.body.error, /Supabase storage request failed/i);

  global.fetch = async () => {
    throw new TypeError("fetch failed");
  };
  const unavailable = await callApi({
    url: "/api/quizzes/quiz-legacy-1",
    method: "DELETE",
    headers: { cookie },
  });
  assert.equal(unavailable.status, 503);
  assert.match(unavailable.body.error, /storage or security service is unavailable/i);
});

test("quiz and result reads, CSV import, and protected deletes retain their response shapes", async () => {
  const cookie = createAdminCookie().split(";")[0];
  const quizzes = await callApi({ url: "/api/quizzes" });
  assert.equal(quizzes.status, 200);
  assert.equal(quizzes.body.quizzes[0].questionCount, 1);

  const quiz = await callApi({
    url: "/api/quizzes/quiz-legacy-1",
  });
  assert.equal(quiz.body.quiz.title, "Stored quiz");

  const imported = await callApi({
    url: "/api/quizzes/import",
    method: "POST",
    headers: { cookie },
    body: {
      title: "Imported",
      csv: "question,answer1,answer2,answer3,answer4,correct,timeLimit\nA question,Yes,No,,,1,20",
    },
  });
  assert.equal(imported.status, 200);
  assert.equal(imported.body.quiz.title, "Imported");
  assert.deepEqual(imported.body.warnings, []);

  const deletedQuiz = await callApi({
    url: "/api/quizzes/quiz-legacy-1",
    method: "DELETE",
    headers: { cookie },
  });
  assert.deepEqual(deletedQuiz.body, { ok: true });

  const results = await callApi({ url: "/api/results" });
  assert.equal(results.body.results[0].winner, "Ada");
  const result = await callApi({
    url: "/api/results/result-legacy-1",
  });
  assert.equal(result.body.result.standings[0].score, 1000);

  const csv = await callApiRaw({
    url: "/api/results/result-legacy-1/csv",
  });
  assert.equal(csv.status, 200);
  assert.match(csv.headers["content-type"], /text\/csv/);
  assert.match(csv.body, /Rank,Name,Score\r\n1,Ada,1000/);

  const deletedResult = await callApi({
    url: "/api/results/result-legacy-1",
    method: "DELETE",
    headers: { cookie },
  });
  assert.deepEqual(deletedResult.body, { ok: true });
});

test("native WebSocket endpoint upgrades connections and answers protocol pings", async () => {
  redis.command = async (...args) => args[0] === "XREVRANGE" ? [] : null;
  const server = http.createServer();
  attachWebSocketServer(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const client = new WebSocket(`ws://127.0.0.1:${address.port}/api/ws`);

  try {
    await new Promise((resolve, reject) => {
      client.once("open", resolve);
      client.once("error", reject);
    });
    const pong = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("WebSocket pong timed out.")), 2000);
      client.once("message", (raw) => {
        clearTimeout(timeout);
        resolve(JSON.parse(raw.toString()));
      });
    });
    client.send(JSON.stringify({ type: "ping" }));
    assert.deepEqual(await pong, { type: "pong" });

    const rejected = new WebSocket(
      `ws://127.0.0.1:${address.port}/api/ws`,
      { headers: { origin: "https://attacker.test" } }
    );
    const status = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Origin check timed out.")), 2000);
      rejected.once("unexpected-response", (_request, response) => {
        clearTimeout(timeout);
        resolve(response.statusCode);
      });
      rejected.once("error", (error) => {
        clearTimeout(timeout);
        reject(error);
      });
    });
    assert.equal(status, 403);
  } finally {
    client.close();
    await new Promise((resolve) => client.once("close", resolve));
    await new Promise((resolve) => server.close(resolve));
  }
});
