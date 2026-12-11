function configurationIssues() {
  const issues = [];
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const adminPassword =
    process.env.QUIZIFY_ADMIN_PASSWORD || process.env.QUIZAWS_ADMIN_PASSWORD;
  const sessionSecret =
    process.env.QUIZIFY_SESSION_SECRET || process.env.QUIZAWS_SESSION_SECRET;

  if (!supabaseUrl) issues.push("SUPABASE_URL");
  else {
    try {
      const url = new URL(supabaseUrl);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        ((process.env.APP_ENV === "production" ||
          process.env.NODE_ENV === "production") &&
          url.protocol !== "https:")
      ) {
        issues.push("SUPABASE_URL");
      }
    } catch {
      issues.push("SUPABASE_URL");
    }
  }
  if (!supabaseKey) issues.push("SUPABASE_SECRET_KEY");
  if (!redisUrl) issues.push("UPSTASH_REDIS_REST_URL");
  else {
    try {
      if (new URL(redisUrl).protocol !== "https:") {
        issues.push("UPSTASH_REDIS_REST_URL");
      }
    } catch {
      issues.push("UPSTASH_REDIS_REST_URL");
    }
  }
  if (!redisToken) issues.push("UPSTASH_REDIS_REST_TOKEN");
  if (!adminPassword) issues.push("QUIZIFY_ADMIN_PASSWORD");
  if (!sessionSecret || sessionSecret.length < 32) {
    issues.push("QUIZIFY_SESSION_SECRET");
  }
  return issues;
}

function assertServerConfiguration() {
  const issues = configurationIssues();
  if (issues.length > 0) {
    const error = new Error(
      `Missing or invalid server environment variables: ${issues.join(", ")}.`
    );
    error.code = "SERVER_CONFIG_INVALID";
    throw error;
  }
}

module.exports = { assertServerConfiguration, configurationIssues };
