const crypto = require("crypto");

const COOKIE_NAME = "quizify_admin";
const LEGACY_COOKIE_NAME = "quizaws_admin";
const SESSION_TTL_SECONDS = 8 * 60 * 60;

function sessionSecret() {
  const secret = process.env.QUIZIFY_SESSION_SECRET || process.env.QUIZAWS_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    const error = new Error("QUIZIFY_SESSION_SECRET must contain at least 32 characters.");
    error.code = "AUTH_NOT_CONFIGURED";
    throw error;
  }
  return secret;
}

function signature(value) {
  return crypto.createHmac("sha256", sessionSecret()).update(value).digest("base64url");
}

function constantTimeEqual(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function passwordMatches(value) {
  const expected = process.env.QUIZIFY_ADMIN_PASSWORD || process.env.QUIZAWS_ADMIN_PASSWORD;
  if (!expected) {
    const error = new Error("QUIZIFY_ADMIN_PASSWORD is not configured.");
    error.code = "AUTH_NOT_CONFIGURED";
    throw error;
  }
  return typeof value === "string" && constantTimeEqual(value, expected);
}

function createAdminCookie(secure = false) {
  const payload = Buffer.from(JSON.stringify({
    expiresAt: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  })).toString("base64url");
  return `${COOKIE_NAME}=${payload}.${signature(payload)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_SECONDS}${secure ? "; Secure" : ""}`;
}

function isAdminRequest(req) {
  const cookie = req.headers.cookie || "";
  const entry = cookie.split(";").map((part) => part.trim())
    .find((part) =>
      part.startsWith(`${COOKIE_NAME}=`) ||
      part.startsWith(`${LEGACY_COOKIE_NAME}=`)
    );
  if (!entry) return false;
  const cookieName = entry.startsWith(`${COOKIE_NAME}=`) ? COOKIE_NAME : LEGACY_COOKIE_NAME;
  const token = entry.slice(cookieName.length + 1);
  const separator = token.lastIndexOf(".");
  if (separator <= 0) return false;

  const payload = token.slice(0, separator);
  const suppliedSignature = token.slice(separator + 1);
  let expectedSignature;
  try {
    expectedSignature = signature(payload);
  } catch {
    return false;
  }
  if (!constantTimeEqual(suppliedSignature, expectedSignature)) return false;

  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return Number.isInteger(claims.expiresAt) && claims.expiresAt > Date.now() / 1000;
  } catch {
    return false;
  }
}

function clearAdminCookie(secure = false) {
  const attributes = `; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure ? "; Secure" : ""}`;
  return [`${COOKIE_NAME}=${attributes}`, `${LEGACY_COOKIE_NAME}=${attributes}`];
}

module.exports = {
  clearAdminCookie,
  createAdminCookie,
  isAdminRequest,
  passwordMatches,
};
