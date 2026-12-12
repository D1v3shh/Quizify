const { createClient } = require("@supabase/supabase-js");

let client;
let clientUrl;
let clientKey;

function getSupabaseClient() {
  const url = process.env.SUPABASE_URL;
  const secretKey =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !secretKey) {
    const error = new Error("SUPABASE_URL and SUPABASE_SECRET_KEY are required.");
    error.code = "STORAGE_NOT_CONFIGURED";
    throw error;
  }

  if (client && clientUrl === url && clientKey === secretKey) return client;
  client = createClient(url, secretKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
    global: {
      fetch: (...args) => globalThis.fetch(...args),
    },
  });
  clientUrl = url;
  clientKey = secretKey;
  return client;
}

function storageError(cause) {
  if (cause?.code?.startsWith("STORAGE_")) return cause;
  const error = new Error("Supabase storage request failed.", { cause });
  error.code =
    cause instanceof TypeError ||
    cause?.name === "FetchError" ||
    cause?.status === 0 ||
    (cause?.code === "" && cause?.message?.startsWith("TypeError: "))
    ? "STORAGE_UNAVAILABLE"
    : "STORAGE_REQUEST_FAILED";
  if (Number.isInteger(cause?.status)) error.status = cause.status;
  return error;
}

async function query(request) {
  try {
    const { data, error } = await request;
    if (error) throw storageError(error);
    return data;
  } catch (cause) {
    throw storageError(cause);
  }
}

module.exports = { getSupabaseClient, query, storageError };
