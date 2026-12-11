// Persistent Supabase storage for finished game results.
const crypto = require("crypto");
const { getSupabaseClient, query } = require("./supabaseClient");

const resultsStore = {
  async save({ id, quizTitle, standings, playerCount, playedAt }) {
    const recordId = id || crypto.randomUUID();
    const resultTimestamp = playedAt || new Date().toISOString();
    const normalizedStandings = standings.map((standing, index) => ({
      rank: index + 1,
      name: standing.name,
      score: standing.score,
    }));
    const result = await query(
      getSupabaseClient()
        .from("game_results")
        .upsert(
          {
            id: recordId,
            quiz_title: String(quizTitle || "Untitled Quiz").slice(0, 120),
            played_at: resultTimestamp,
            player_count: playerCount ?? standings.length,
            winner: standings[0] ? standings[0].name : null,
            standings: normalizedStandings,
          },
          { onConflict: "id" }
        )
        .select("id,quiz_title,played_at,player_count,winner,standings")
        .single()
    );
    if (!result) throw new Error("Supabase did not return the saved game result.");
    return {
      id: result.id,
      quizTitle: result.quiz_title,
      playedAt: result.played_at,
      playerCount: result.player_count,
      winner: result.winner,
      standings: result.standings,
    };
  },

  async list() {
    const results = await query(
      getSupabaseClient()
        .from("game_results")
        .select("id,quiz_title,played_at,player_count,winner")
        .order("played_at", { ascending: false })
    );
    return results.map((result) => ({
      id: result.id,
      quizTitle: result.quiz_title,
      playedAt: result.played_at,
      playerCount: result.player_count,
      winner: result.winner,
    }));
  },

  async get(id) {
    if (typeof id !== "string" || !id || id.length > 200) return null;
    const result = await query(
      getSupabaseClient()
        .from("game_results")
        .select("id,quiz_title,played_at,player_count,winner,standings")
        .eq("id", id)
        .maybeSingle()
    );
    if (!result) return null;
    return {
      id: result.id,
      quizTitle: result.quiz_title,
      playedAt: result.played_at,
      playerCount: result.player_count,
      winner: result.winner,
      standings: result.standings,
    };
  },

  async remove(id) {
    if (typeof id !== "string" || !id || id.length > 200) return false;
    const removed = await query(
      getSupabaseClient()
        .from("game_results")
        .delete()
        .eq("id", id)
        .select("id")
        .maybeSingle()
    );
    return Boolean(removed);
  },
};

module.exports = { resultsStore };
