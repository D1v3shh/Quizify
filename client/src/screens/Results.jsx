import React, { useEffect, useRef, useState } from "react";
import { adminFetch } from "../adminApi.js";
import DashboardShell from "../components/DashboardShell.jsx";
import DashboardIcon from "../components/DashboardIcon.jsx";

export default function Results({ onExit, onQuizzes }) {
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState(null);
  const [deletingIds, setDeletingIds] = useState(() => new Set());
  const deletingIdsRef = useRef(new Set());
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
    if (deletingIdsRef.current.has(id)) return;
    if (!confirm("Delete this result?")) return;
    deletingIdsRef.current.add(id);
    setDeletingIds(new Set(deletingIdsRef.current));
    setError("");
    setStatus("");
    try {
      const response = await adminFetch(`/api/results/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || `Could not delete that result (HTTP ${response.status}).`);
      }
      setResults((previous) => previous.filter((result) => result.id !== id));
      setStatus("Game result deleted.");
    } catch (deleteError) {
      setError(
        deleteError instanceof TypeError
          ? "Could not reach the Quizify API. The result was not removed from this list."
          : deleteError.message || "Could not delete that result."
      );
    } finally {
      deletingIdsRef.current.delete(id);
      setDeletingIds(new Set(deletingIdsRef.current));
    }
  }

  function fmtDate(iso) {
    try {
      return new Date(iso).toLocaleString();
    } catch {
      return iso;
    }
  }

  function navigate(destination) {
    if (destination === "overview") onExit();
    if (destination === "results") setSelected(null);
    if (destination === "quizzes") onQuizzes();
  }

  if (selected) {
    return (
      <DashboardShell active="results" pageTitle="Game recap" onNavigate={navigate}>
        <section className="dashboard-page-heading">
          <div>
            <div className="dashboard-eyebrow">GAME RECAP</div>
            <h1>{selected.quizTitle}</h1>
            <p>
              {fmtDate(selected.playedAt)} <span aria-hidden="true">·</span>{" "}
              {selected.playerCount} player{selected.playerCount === 1 ? "" : "s"}
            </p>
          </div>
          <button className="dashboard-button dashboard-button-secondary" type="button" onClick={() => setSelected(null)}>
            <DashboardIcon name="arrow" className="dashboard-icon-reverse" />
            Back to history
          </button>
        </section>

        <section className="dashboard-panel dashboard-result-panel">
          <div className="dashboard-result-panel-heading">
            <div>
              <div className="dashboard-eyebrow">FINAL STANDINGS</div>
              <h2>Leaderboard</h2>
            </div>
            <a className="dashboard-button dashboard-button-secondary" href={`/api/results/${selected.id}/csv`}>
              <DashboardIcon name="download" />
              Download CSV
            </a>
          </div>

          {selected.standings[0] && (
            <div className="dashboard-podium" aria-label="Top three finishers">
              {podiumStandings.map((standing) => (
                <div
                  className={`dashboard-podium-place ${standing.rank === 1 ? "first" : standing.rank === 2 ? "second" : "third"}`}
                  key={standing.rank}
                >
                  <span className="dashboard-podium-rank">#{standing.rank}</span>
                  <strong>{standing.name}</strong>
                  <span>{standing.score.toLocaleString()} pts</span>
                </div>
              ))}
            </div>
          )}

          <ol className="dashboard-leaderboard">
            {selected.standings.map((standing) => (
              <li key={standing.rank}>
                <span className="dashboard-rank">#{standing.rank}</span>
                <span className="dashboard-standing-name">{standing.name}</span>
                <span className="dashboard-score">{standing.score.toLocaleString()} pts</span>
              </li>
            ))}
          </ol>
        </section>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell active="results" pageTitle="Game history" onNavigate={navigate}>
      <section className="dashboard-page-heading">
        <div>
          <div className="dashboard-eyebrow">YOUR GAMES</div>
          <h1>Game history</h1>
          <p>Relive the highlights and download your final scores.</p>
        </div>
        <button className="dashboard-button dashboard-button-secondary" type="button" onClick={onQuizzes}>
          <DashboardIcon name="quizzes" />
          My quizzes
        </button>
      </section>

      {error && <div className="dashboard-alert error" role="alert">{error}</div>}
      {status && <div className="dashboard-alert dashboard-import-success" role="status">{status}</div>}

      {!loading && results.length > 0 && (
        <div className="dashboard-library-toolbar">
          <div className="dashboard-library-count">
            <strong>{results.length}</strong>
            <span>{results.length === 1 ? "completed game" : "completed games"}</span>
          </div>
          <span className="dashboard-history-caption">Your saved game recaps</span>
        </div>
      )}

      {loading ? (
        <div className="dashboard-empty-state" role="status">Loading game history…</div>
      ) : results.length === 0 ? (
        <div className="dashboard-empty-state">
          <span className="dashboard-empty-icon"><DashboardIcon name="results" /></span>
          <strong>No finished games yet</strong>
          <span>Completed game results will be saved here automatically.</span>
          <button className="dashboard-button dashboard-button-primary" type="button" onClick={onQuizzes}>
            <DashboardIcon name="quizzes" />
            Browse quizzes
          </button>
        </div>
      ) : (
        <section className="dashboard-history-grid" aria-label="Past games">
          {results.map((result) => (
            <article className="dashboard-history-card" key={result.id}>
              <div className="dashboard-history-card-top">
                <span className="dashboard-action-icon amber"><DashboardIcon name="results" /></span>
                <span className="dashboard-history-date">{fmtDate(result.playedAt)}</span>
              </div>
              <div className="dashboard-history-card-copy">
                <h2 title={result.quizTitle}>{result.quizTitle}</h2>
                <p>{result.playerCount} player{result.playerCount === 1 ? "" : "s"}</p>
                {result.winner && (
                  <span className="dashboard-winner-chip">
                    <DashboardIcon name="sparkles" />
                    {result.winner}
                  </span>
                )}
              </div>
              <div className="dashboard-history-actions">
                <button className="dashboard-button dashboard-button-primary" type="button" onClick={() => open(result.id)}>
                  View recap
                  <DashboardIcon name="arrow" />
                </button>
                <a className="dashboard-icon-button" href={`/api/results/${result.id}/csv`} aria-label={`Download ${result.quizTitle} results as CSV`} title="Download CSV">
                  <DashboardIcon name="download" />
                </a>
                <button className="dashboard-icon-button dashboard-danger-button" type="button" onClick={() => remove(result.id)} disabled={deletingIds.has(result.id)} aria-label={`Delete ${result.quizTitle} results`} title="Delete result">
                  {deletingIds.has(result.id) ? "…" : <DashboardIcon name="trash" />}
                </button>
              </div>
            </article>
          ))}
        </section>
      )}
    </DashboardShell>
  );
}
