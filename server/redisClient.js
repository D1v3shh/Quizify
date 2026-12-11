const { Redis } = require("@upstash/redis");

let client;
let clientUrl;
let clientToken;

function getClient() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    const error = new Error(
      "UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are required."
    );
    error.code = "REDIS_NOT_CONFIGURED";
    throw error;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch (cause) {
    const error = new Error("UPSTASH_REDIS_REST_URL is invalid.", { cause });
    error.code = "REDIS_CONFIG_INVALID";
    throw error;
  }
  if (parsedUrl.protocol !== "https:") {
    const error = new Error("UPSTASH_REDIS_REST_URL must use HTTPS.");
    error.code = "REDIS_CONFIG_INVALID";
    throw error;
  }

  if (!client || clientUrl !== url || clientToken !== token) {
    client = new Redis({
      url,
      token,
      automaticDeserialization: false,
    });
    clientUrl = url;
    clientToken = token;
  }
  return client;
}

function unavailable(message, cause) {
  if (cause?.code?.startsWith("REDIS_")) throw cause;
  const error = new Error(message, { cause });
  error.code = "REDIS_UNAVAILABLE";
  throw error;
}

async function command(...args) {
  const name = String(args[0] || "").toUpperCase();
  try {
    const redis = getClient();
    if (name === "GET") return await redis.get(String(args[1]));
    if (name === "DEL") return await redis.del(...args.slice(1).map(String));
    if (name === "EXPIRE") return await redis.expire(String(args[1]), Number(args[2]));

    if (name === "SET") {
      const expiryIndex = args.findIndex((argument, index) =>
        index > 2 && String(argument).toUpperCase() === "EX"
      );
      if (expiryIndex < 0) throw new Error("Redis SET requires an expiry.");
      return await redis.set(String(args[1]), String(args[2]), {
        ex: Number(args[expiryIndex + 1]),
      });
    }

    if (name === "XADD") {
      const [, key, maxLengthKeyword, comparison, maxLength, id, ...pairs] = args;
      if (
        String(maxLengthKeyword).toUpperCase() !== "MAXLEN" ||
        !["~", "="].includes(String(comparison)) ||
        pairs.length % 2 !== 0
      ) {
        throw new Error("Redis XADD arguments are invalid.");
      }
      const fields = Object.fromEntries(
        Array.from({ length: pairs.length / 2 }, (_, index) => [
          String(pairs[index * 2]),
          String(pairs[index * 2 + 1]),
        ])
      );
      return await redis.xadd(String(key), String(id), fields, {
        trim: {
          type: "MAXLEN",
          threshold: Number(maxLength),
          comparison,
        },
      });
    }

    if (name === "XREVRANGE") {
      const countIndex = args.findIndex((argument) =>
        String(argument).toUpperCase() === "COUNT"
      );
      const count = countIndex >= 0 ? Number(args[countIndex + 1]) : undefined;
      return await redis.xrevrange(
        String(args[1]),
        String(args[2]),
        String(args[3]),
        count
      );
    }

    if (name === "XREAD") {
      const countIndex = args.findIndex((argument) =>
        String(argument).toUpperCase() === "COUNT"
      );
      const streamsIndex = args.findIndex((argument) =>
        String(argument).toUpperCase() === "STREAMS"
      );
      if (streamsIndex < 0 || args.length !== streamsIndex + 3) {
        throw new Error("Redis XREAD arguments are invalid.");
      }
      const count = countIndex >= 0 ? Number(args[countIndex + 1]) : undefined;
      return await redis.xread(String(args[streamsIndex + 1]), String(args[streamsIndex + 2]), {
        ...(count === undefined ? {} : { count }),
      });
    }

    throw new Error(`Unsupported Redis command: ${name || "unknown"}.`);
  } catch (cause) {
    return unavailable("Redis command failed.", cause);
  }
}

async function evaluate(script, keys = [], args = []) {
  try {
    return await getClient().eval(script, keys.map(String), args.map(String));
  } catch (cause) {
    return unavailable("Redis script failed.", cause);
  }
}

async function rateLimit(key, limit, windowSeconds) {
  const script = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then
  redis.call("EXPIRE", KEYS[1], ARGV[1])
end
return count
`;
  const count = Number(await evaluate(script, [key], [windowSeconds]));
  return { allowed: count <= limit, remaining: Math.max(0, limit - count) };
}

module.exports = { command, evaluate, rateLimit };
