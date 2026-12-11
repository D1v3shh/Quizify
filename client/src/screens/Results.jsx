import React, { useEffect, useState } from "react";
import { adminFetch } from "../adminApi.js";

// Past game results: a list of finished games (who won, when, how many players),
// with a detail view showing full standings and a CSV download.
export default function Results({ onExit }) {
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null); // full result detail
  const topStandings = selected?.standings.slice(0, 3) || [];
  const podiumStandings = topStandings.length > 1
    ? [topStandings[1], topStandings[0], topStandings[2]].filter(Boolean)
    : topStandings;

  async function load() {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/results");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load results.");
      setResults(data.results || []);
    } catch (loadError) {
      setError(loadError.message || "Could not load results.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function open(id) {
    try {
      const res = await fetch(`/api/results/${id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not open that result.");
      setSelected(data.result);
    } catch (openError) {
      setError(openError.message || "Could not open that result.");
    }
  }

  async function remove(id) {
    if (!confirm("Delete this result?")) return;
    try {
      const response = await adminFetch(`/api/results/${id}`, { method: "DELETE" });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Could not delete that result.");
      }
      setResults((prev) => prev.filter((r) => r.id !== id));
    } catch (deleteError) {
      setError(deleteError.message || "Could not delete that result.");
    }
  }

  function fmtDate(iso) {
    try {
      return new Date(iso).toLocaleString();
    } catch {
      return iso;
    }
  }

  // ---- Detail view ----
  if (selected) {
    return (
      <div className="screen">
        <div className="card wide">
          <div className="row">
            <div>
              <div className="hero-brand"><span className="brand-mark" aria-hidden="true">Q</span> GAME RECAP</div>
              <h1 style={{ fontSize: "2.2rem" }}>{selected.quizTitle}</h1>
            </div>
            <span className="spacer" />
            <button className="btn-secondary" onClick={() => setSelected(null)}>
              Back to list
            </button>
          </div>
          <p style={{ color: "var(--muted-ink)" }}>
            {fmtDate(selected.playedAt)} · {selected.playerCount} player
            {selected.playerCount === 1 ? "" : "s"}
          </p>

          <a
            className="btn-primary button-link"
            style={{ display: "inline-block", textDecoration: "none", textAlign: "center" }}
            href={`/api/results/${selected.id}/csv`}
          >
            ↓ Download results as CSV
          </a>

          {selected.standings[0] && (
            <div className="podium" aria-label="Top three finishers">
              {podiumStandings.map((standing) => (
                <div className={`podium-place ${standing.rank === 1 ? "first" : standing.rank === 2 ? "second" : "third"}`} key={standing.rank}>
                  <span className="podium-medal" aria-hidden="true">{standing.rank === 1 ? "🥇" : standing.rank === 2 ? "🥈" : "🥉"}</span>
                  <strong>{standing.name}</strong>
                  <span>{standing.score.toLocaleString()} pts</span>
                </div>
              ))}
            </div>
          )}
          <h2>Final standings</h2>
          <ol className="leaderboard" style={{ maxWidth: "100%", marginTop: 20 }}>
            {selected.standings.map((s) => (
              <li key={s.rank}>
                <span className="rank">#{s.rank}</span>
                {s.name}
                <span className="score">{s.score.toLocaleString()} pts</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    );
  }

  // ---- List view ----
  return (
    <div className="screen">
      <div className="card wide">
        <div className="row">
          <div>
            <div className="hero-brand"><span className="brand-mark" aria-hidden="true">Q</span> Quizify</div>
            <h1 style={{ fontSize: "2.3rem" }}>Game history</h1>
            <p style={{ color: "var(--muted-ink)", margin: "8px 0 0" }}>Relive the highlights and download your final scores.</p>
          </div>
          <span className="spacer" />
          <button className="btn-secondary" onClick={onExit}>
            Back home
          </button>
        </div>

        {error && <div className="error">{error}</div>}
        <div style={{ height: 16 }} />

        {loading ? (
          <div className="loading-state" role="status">Loading game history…</div>
        ) : results.length === 0 ? (
          <div className="empty-state">
            <strong>No finished games yet</strong>
            Completed game results will be saved here automatically.
          </div>
        ) : (
          results.map((r) => (
            <div className="history-card" key={r.id}>
              <div className="history-icon" aria-hidden="true">🏆</div>
              <div style={{ minWidth: 180 }}>
                <strong style={{ fontSize: "1.1rem" }}>{r.quizTitle}</strong>
                <div style={{ color: "var(--muted-ink)", fontSize: "0.9rem", marginTop: 4 }}>
                    {fmtDate(r.playedAt)} · {r.playerCount} player
                    {r.playerCount === 1 ? "" : "s"}
                    {r.winner ? ` · 🏆 ${r.winner}` : ""}
                </div>
              </div>
              <span className="spacer" />
              <div className="quiz-card-actions">
                <button
                  className="btn-primary"
                  onClick={() => open(r.id)}
                >
                  View
                </button>
                <a
                  className="btn-secondary button-link"
                  style={{ textDecoration: "none", textAlign: "center" }}
                  href={`/api/results/${r.id}/csv`}
                >
                  ↓ CSV
                </a>
                <button
                  className="btn-secondary"
                  onClick={() => remove(r.id)}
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
