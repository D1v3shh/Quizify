import React, { useEffect, useState } from "react";
import { adminFetch } from "../adminApi.js";

// Lists the host's saved quizzes (loaded from the server). Lets the host
// go live with one, edit it, delete it, or create a new one.
export default function MyQuizzes({ error: gameError, onGoLive, onCreate, onImport, onEdit, onExit }) {
  const [quizzes, setQuizzes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/quizzes");
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not load your quizzes.");
        return;
      }
      setQuizzes(data.quizzes || []);
    } catch {
      setError("Could not load your quizzes.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const filteredQuizzes = quizzes.filter((quiz) =>
    quiz.title.toLowerCase().includes(search.trim().toLowerCase())
  );

  async function remove(id) {
    if (!confirm("Delete this quiz? This cannot be undone.")) return;
    try {
      const response = await adminFetch(`/api/quizzes/${id}`, { method: "DELETE" });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setError(data.error || "Could not delete that quiz.");
        return;
      }
      setQuizzes((prev) => prev.filter((q) => q.id !== id));
    } catch {
      setError("Could not delete that quiz.");
    }
  }

  return (
    <div className="screen">
      <div className="card wide">
        <div className="row">
          <div>
            <div className="hero-brand"><span className="brand-mark" aria-hidden="true">Q</span> Quizify</div>
            <h1 style={{ fontSize: "2.3rem" }}>Your quiz library</h1>
            <p style={{ color: "var(--muted-ink)", margin: "8px 0 0" }}>Pick a quiz and bring your room to life.</p>
          </div>
          <span className="spacer" />
          <button className="btn-secondary" onClick={onExit} aria-label="Back to home">
            Back
          </button>
        </div>

        <div style={{ height: 24 }} />
        <div className="row wrap">
          <button className="btn-primary" style={{ width: "auto", flex: 1 }} onClick={onCreate}>
            + Create a quiz
          </button>
          <button className="btn-secondary" onClick={onImport}>
            ↑ Import CSV
          </button>
        </div>

        {gameError && <div className="error">{gameError}</div>}
        {error && <div className="error">{error}</div>}

        <div style={{ height: 24 }} />
        {!loading && quizzes.length > 0 && (
          <label style={{ maxWidth: 420, marginTop: 0 }}>
            <span className="sr-only">Search quizzes</span>
            <input
              type="search"
              placeholder="Search your quizzes…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Search quizzes"
            />
          </label>
        )}

        {loading ? (
          <div className="loading-state" role="status">Loading your quiz library…</div>
        ) : quizzes.length === 0 ? (
          <div className="empty-state">
            <strong>Your first quiz starts here</strong>
            Create or import a quiz and it will be ready to host anytime.
          </div>
        ) : filteredQuizzes.length === 0 ? (
          <div className="empty-state">No quizzes match “{search}”. Try another search.</div>
        ) : (
          filteredQuizzes.map((q, index) => (
            <div className="history-card quiz-card" key={q.id}>
              <div className="history-icon" aria-hidden="true">{["✦", "◇", "◉", "✧"][index % 4]}</div>
              <div className="quiz-card-main">
                <strong style={{ fontSize: "1.12rem" }}>{q.title}</strong>
                <div style={{ color: "var(--muted-ink)", fontSize: "0.9rem", marginTop: 4 }}>
                    {q.questionCount} question{q.questionCount === 1 ? "" : "s"}
                </div>
              </div>
              <span className="spacer" />
              <div className="quiz-card-actions">
                <button
                  className="btn-primary"
                  style={{ width: "auto" }}
                  onClick={() => onGoLive(q.id)}
                >
                  ▶ Go live
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => onEdit(q.id)}
                >
                  Edit
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => remove(q.id)}
                >
                  Delete
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
