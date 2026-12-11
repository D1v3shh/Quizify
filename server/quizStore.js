// Persistent quiz storage backed by Supabase PostgreSQL.
const crypto = require("crypto");
const { getSupabaseClient, query } = require("./supabaseClient");

function normalizeQuizContent(quiz) {
  if (!quiz || !Array.isArray(quiz.questions) || quiz.questions.length === 0) {
    return null;
  }
  const questions = quiz.questions
    .filter(
      (question) =>
        question &&
        typeof question.text === "string" &&
        Array.isArray(question.answers) &&
        question.answers.length >= 2 &&
        Number.isInteger(question.correctIndex) &&
        question.correctIndex >= 0 &&
        question.correctIndex < question.answers.length
    )
    .map((question) => ({
      text: question.text.slice(0, 300),
      answers: question.answers.slice(0, 4).map((answer) => String(answer).slice(0, 120)),
      correctIndex: question.correctIndex,
      timeLimit:
        Number.isFinite(question.timeLimit) &&
        question.timeLimit >= 5 &&
        question.timeLimit <= 120
          ? Math.round(question.timeLimit)
          : 20,
    }))
    .filter((question) => question.correctIndex < question.answers.length);

  if (questions.length === 0) return null;
  return {
    title: String(quiz.title || "Untitled Quiz").slice(0, 120),
    questions,
  };
}

const store = {
  async list() {
    const quizzes = await query(
      getSupabaseClient()
        .from("quizzes")
        .select("id,title,questions,created_at,updated_at")
        .order("updated_at", { ascending: false })
    );
    return quizzes.map((quiz) => ({
      id: quiz.id,
      title: quiz.title,
      questionCount: quiz.questions.length,
      updatedAt: quiz.updated_at,
    }));
  },

  async get(id) {
    if (typeof id !== "string" || !id || id.length > 200) return null;
    const quiz = await query(
      getSupabaseClient()
        .from("quizzes")
        .select("id,title,questions,created_at,updated_at")
        .eq("id", id)
        .maybeSingle()
    );
    return quiz
      ? {
          id: quiz.id,
          title: quiz.title,
          questions: quiz.questions,
          createdAt: quiz.created_at,
          updatedAt: quiz.updated_at,
        }
      : null;
  },

  async save(quiz) {
    const content = normalizeQuizContent(quiz);
    if (!content) return null;

    const id = quiz.id === undefined ? crypto.randomUUID() : String(quiz.id);
    if (!id || id.length > 200) return null;
    const now = new Date().toISOString();
    const existing = quiz.id === undefined ? null : await this.get(id);
    const saved = await query(
      getSupabaseClient()
        .from("quizzes")
        .upsert(
          {
            id,
            ...content,
            created_at: existing?.createdAt || now,
            updated_at: now,
          },
          { onConflict: "id" }
        )
        .select("id,title,questions,created_at,updated_at")
        .single()
    );
    if (!saved) throw new Error("Supabase did not return the saved quiz.");
    return {
      id: saved.id,
      title: saved.title,
      questions: saved.questions,
      createdAt: saved.created_at,
      updatedAt: saved.updated_at,
    };
  },

  async remove(id) {
    if (typeof id !== "string" || !id || id.length > 200) return false;
    const removed = await query(
      getSupabaseClient()
        .from("quizzes")
        .delete()
        .eq("id", id)
        .select("id")
        .maybeSingle()
    );
    return Boolean(removed);
  },
};

module.exports = { store, normalizeQuizContent };
