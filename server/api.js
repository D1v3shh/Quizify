const crypto = require("crypto");
const { csvToQuiz, toCSV } = require("./csv");
const { clearAdminCookie, createAdminCookie, isAdminRequest, passwordMatches } = require("./adminAuth");
const { getClientIp: resolveClientIp } = require("./clientIp");
const redis = require("./redisClient");
const { store } = require("./quizStore");
const { resultsStore } = require("./resultsStore");

function json(res, status, value) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(value));
}

function validRecordId(id) {
  return typeof id === "string" && id.trim().length > 0 && id.length <= 200;
}

function getClientIp(req) {
  return resolveClientIp(req.headers, req.socket?.remoteAddress);
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originUrl = new URL(origin);
    const requestHost = (req.headers["x-forwarded-host"] || req.headers.host)
      ?.split(",")[0].trim();
    const forwardedProtocol = req.headers["x-forwarded-proto"]?.split(",")[0].trim();
    const requestProtocol = forwardedProtocol
      ? `${forwardedProtocol.replace(/:$/, "")}:`
      : (req.socket?.encrypted ? "https:" : "http:");
    if (!requestHost) return false;
    if (originUrl.protocol !== requestProtocol) return false;
    if (originUrl.host.toLowerCase() === requestHost.toLowerCase()) return true;
    const localHosts = new Set(["localhost", "127.0.0.1", "::1"]);
    return originUrl.protocol === "http:" &&
      localHosts.has(originUrl.hostname) &&
      requestHost.split(":")[0].replace(/^\[|\]$/g, "").toLowerCase() === originUrl.hostname.toLowerCase();
  } catch {
    return false;
  }
}

async function limitRequest(scope, req, maximum, windowSeconds) {
  const ipHash = crypto.createHash("sha256").update(getClientIp(req)).digest("hex");
  const result = await redis.rateLimit(`rate:${scope}:${ipHash}`, maximum, windowSeconds);
  return result.allowed;
}

async function requireAdmin(req, res) {
  if (isAdminRequest(req)) return true;
  json(res, 401, { error: "Host authorization required. Sign in with the configured host password." });
  return false;
}

async function handleApi(req, res) {
  try {
    const url = new URL(req.url, "http://localhost");
    let segments;
    try {
      segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    } catch {
      return json(res, 400, { error: "The requested record ID is invalid." });
    }
    const method = req.method.toUpperCase();
    const body = req.body;
    if (["POST", "DELETE", "PUT", "PATCH"].includes(method) && !sameOrigin(req)) {
      return json(res, 403, { error: "Cross-origin changes are not allowed." });
    }
    if (method === "GET" && url.pathname === "/api/health") {
      return json(res, 200, { ok: true });
    }

    if (url.pathname === "/api/admin/session" && method === "GET") {
      return json(res, 200, { authenticated: isAdminRequest(req) });
    }
    if (url.pathname === "/api/admin/session" && method === "DELETE") {
      const secure = !!process.env.VERCEL || req.headers["x-forwarded-proto"] === "https";
      res.setHeader("Set-Cookie", clearAdminCookie(secure));
      return json(res, 200, { ok: true });
    }
    if (url.pathname === "/api/admin/session" && method === "POST") {
      if (!(await limitRequest("admin-login", req, 5, 15 * 60))) {
        return json(res, 429, { error: "Too many sign-in attempts. Try again later." });
      }
      if (!passwordMatches(body?.password)) {
        return json(res, 401, { error: "Incorrect host password." });
      }
      const secure = !!process.env.VERCEL || req.headers["x-forwarded-proto"] === "https";
      res.setHeader("Set-Cookie", createAdminCookie(secure));
      return json(res, 200, { ok: true });
    }

    if (method === "GET" && url.pathname === "/api/quizzes") {
      return json(res, 200, { quizzes: await store.list() });
    }
    if (segments[1] === "quizzes" && segments[2] === "import" && method === "POST") {
      if (!(await requireAdmin(req, res))) return;
      const csvText = typeof body === "string" ? body : body?.csv;
      const title = typeof body === "object" && body ? body.title : url.searchParams.get("title");
      if (typeof csvText !== "string" || !csvText.trim()) {
        return json(res, 400, { error: "No CSV content provided." });
      }
      const { quiz, warnings } = csvToQuiz(csvText, String(title || "Imported Quiz"));
      if (!quiz) {
        return json(res, 400, {
          error: `Could not import. ${warnings[0] || "No valid questions found."}`,
          warnings,
        });
      }
      const saved = await store.save(quiz);
      if (!saved) return json(res, 400, { error: "Import produced an invalid quiz." });
      return json(res, 200, { quiz: saved, warnings });
    }
    if (method === "POST" && url.pathname === "/api/quizzes") {
      if (!(await requireAdmin(req, res))) return;
      const saved = await store.save(body || {});
      if (!saved) {
        return json(res, 400, {
          error: "Invalid quiz. Need a title and at least one valid question.",
        });
      }
      return json(res, 200, { quiz: saved });
    }
    if (segments[1] === "quizzes" && segments.length === 3 && method === "GET") {
      if (!validRecordId(segments[2])) return json(res, 400, { error: "The quiz ID is invalid." });
      const quiz = await store.get(segments[2]);
      return quiz ? json(res, 200, { quiz }) : json(res, 404, { error: "Quiz not found." });
    }
    if (segments[1] === "quizzes" && segments.length === 3 && method === "DELETE") {
      if (!(await requireAdmin(req, res))) return;
      if (!validRecordId(segments[2])) return json(res, 400, { error: "The quiz ID is invalid." });
      const removed = await store.remove(segments[2]);
      return removed ? json(res, 200, { ok: true }) : json(res, 404, { error: "Quiz not found." });
    }

    if (method === "GET" && url.pathname === "/api/results") {
      return json(res, 200, { results: await resultsStore.list() });
    }
    if (segments[1] === "results" && segments.length === 4 && segments[3] === "csv" && method === "GET") {
      if (!validRecordId(segments[2])) return json(res, 400, { error: "The result ID is invalid." });
      const result = await resultsStore.get(segments[2]);
      if (!result) return json(res, 404, { error: "Result not found." });
      const rows = [["Rank", "Name", "Score"], ...result.standings.map((standing) => [
        standing.rank,
        standing.name,
        standing.score,
      ])];
      const safeTitle = result.quizTitle.replace(/[^a-z0-9]+/gi, "_").slice(0, 40);
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="results_${safeTitle}_${result.id.slice(0, 8)}.csv"`
      );
      return res.end(toCSV(rows));
    }
    if (segments[1] === "results" && segments.length === 3 && method === "GET") {
      if (!validRecordId(segments[2])) return json(res, 400, { error: "The result ID is invalid." });
      const result = await resultsStore.get(segments[2]);
      return result ? json(res, 200, { result }) : json(res, 404, { error: "Result not found." });
    }
    if (segments[1] === "results" && segments.length === 3 && method === "DELETE") {
      if (!(await requireAdmin(req, res))) return;
      if (!validRecordId(segments[2])) return json(res, 400, { error: "The result ID is invalid." });
      const removed = await resultsStore.remove(segments[2]);
      return removed ? json(res, 200, { ok: true }) : json(res, 404, { error: "Result not found." });
    }

    if (segments[0] === "api") return json(res, 404, { error: "API endpoint not found." });
    return json(res, 404, { error: "Not found." });
  } catch (error) {
    console.error("API request failed:", error.code || "UNEXPECTED_ERROR", error.message);
    if (error.code === "STORAGE_NOT_CONFIGURED" || error.code === "STORAGE_UNAVAILABLE" ||
        error.code === "REDIS_NOT_CONFIGURED" || error.code === "REDIS_CONFIG_INVALID" ||
        error.code === "REDIS_UNAVAILABLE" ||
        error.code === "AUTH_NOT_CONFIGURED") {
      return json(res, 503, { error: "A required server-side storage or security service is unavailable." });
    }
    if (error.code === "STORAGE_REQUEST_FAILED") {
      return json(res, 503, { error: "Supabase storage request failed." });
    }
    return json(res, 500, { error: "The server could not process this request." });
  }
}

module.exports = { handleApi, sameOrigin };
