require("../server/loadEnv");

const fs = require("node:fs");
const path = require("node:path");
const { getSupabaseClient, query } = require("../server/supabaseClient");

const DATA_DIR = path.resolve(
  process.env.QUIZIFY_DATA_DIR ||
    process.env.QUIZAWS_DATA_DIR ||
    path.join(__dirname, "..", "server", "data")
);
const VERIFY_BATCH_SIZE = 100;

function readRecords(filename, key) {
  const file = path.join(DATA_DIR, filename);
  if (!fs.existsSync(file)) return [];
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(data[key])) {
    throw new Error(`${file} does not contain a "${key}" array.`);
  }
  return data[key];
}

function backUpSourceFiles() {
  for (const filename of ["quizzes.json", "results.json"]) {
    const source = path.join(DATA_DIR, filename);
    if (!fs.existsSync(source)) continue;
    const backup = `${source}.pre-supabase.bak`;
    if (!fs.existsSync(backup)) {
      fs.copyFileSync(source, backup, fs.constants.COPYFILE_EXCL);
    }
  }
}

function requireRecordId(record, label) {
  if (record.id === undefined || record.id === null || String(record.id) === "") {
    throw new Error(`${label} has no ID; refusing to lose its identity.`);
  }
  return String(record.id);
}

function assertUniqueIds(table, records) {
  const ids = records.map(({ id }) => id);
  if (new Set(ids).size !== ids.length) {
    throw new Error(`The local ${table} data contains duplicate IDs; refusing to import it.`);
  }
}

async function upsertMissing(table, records) {
  if (records.length === 0) return;
  const client = getSupabaseClient();
  await query(
    client.from(table).upsert(records, {
      onConflict: "id",
      ignoreDuplicates: true,
    })
  );
}

async function verifyRecords(table, ids) {
  const client = getSupabaseClient();
  let verified = 0;
  for (let index = 0; index < ids.length; index += VERIFY_BATCH_SIZE) {
    const batch = ids.slice(index, index + VERIFY_BATCH_SIZE);
    const rows = await query(
      client.from(table).select("id").in("id", batch)
    );
    verified += rows.length;
  }
  if (verified !== ids.length) {
    throw new Error(`Supabase verification failed for ${table}: expected ${ids.length}, found ${verified}.`);
  }
}

async function migrate() {
  backUpSourceFiles();
  const quizzes = readRecords("quizzes.json", "quizzes");
  const results = readRecords("results.json", "results");
  const migrationTime = new Date().toISOString();

  const quizRecords = quizzes.map((quiz) => {
    const id = requireRecordId(quiz, `Quiz "${quiz.title || "Untitled"}"`);
    if (!Array.isArray(quiz.questions)) {
      throw new Error(`Quiz ${id} has invalid questions; refusing to import it.`);
    }
    return {
      id,
      title: quiz.title || "Untitled Quiz",
      questions: quiz.questions,
      created_at: quiz.createdAt || quiz.created_at || migrationTime,
      updated_at: quiz.updatedAt || quiz.updated_at || migrationTime,
    };
  });
  const resultRecords = results.map((result) => {
    const id = requireRecordId(result, `Result for "${result.quizTitle || "Untitled"}"`);
    if (!Array.isArray(result.standings)) {
      throw new Error(`Result ${id} has invalid standings; refusing to import it.`);
    }
    return {
      id,
      quiz_title: result.quizTitle || result.quiz_title || "Untitled Quiz",
      played_at: result.playedAt || result.played_at || migrationTime,
      player_count:
        result.playerCount ?? result.player_count ?? result.standings.length,
      winner: result.winner ?? result.standings[0]?.name ?? null,
      standings: result.standings,
    };
  });

  assertUniqueIds("quizzes", quizRecords);
  assertUniqueIds("game_results", resultRecords);
  await upsertMissing("quizzes", quizRecords);
  await upsertMissing("game_results", resultRecords);
  await verifyRecords("quizzes", quizRecords.map(({ id }) => id));
  await verifyRecords("game_results", resultRecords.map(({ id }) => id));

  console.log(`Verified ${quizRecords.length} quiz(es) and ${resultRecords.length} result(s).`);
  console.log(`Original JSON files were retained at ${DATA_DIR}.`);
  console.log("Existing Supabase rows with matching IDs were not overwritten.");
}

migrate().catch((error) => {
  console.error("JSON to Supabase migration failed:", error.message);
  process.exitCode = 1;
});
