import React, { useEffect, useRef, useState } from "react";
import { adminFetch } from "../adminApi.js";
import DashboardShell from "../components/DashboardShell.jsx";
import DashboardIcon from "../components/DashboardIcon.jsx";

export default function MyQuizzes({
  error: gameError,
  importFeedback,
  onGoLive,
  onCreate,
  onImport,
  onEdit,
  onExit,
  onNavigate,
}) {
  const [quizzes, setQuizzes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [deletingIds, setDeletingIds] = useState(() => new Set());
  const deletingIdsRef = useRef(new Set());
  const importFileRef = useRef(null);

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
    if (deletingIdsRef.current.has(id)) return;
    if (!confirm("Delete this quiz? This cannot be undone.")) return;
    deletingIdsRef.current.add(id);
    setDeletingIds(new Set(deletingIdsRef.current));
    setError("");
    setStatus("");
    try {
      const response = await adminFetch(`/api/quizzes/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (response.status === 401) {
          setError("Sign in from the host dashboard before deleting quizzes.");
          return;
        }
        setError(data.error || `Could not delete that quiz (HTTP ${response.status}).`);
        return;
      }
      setQuizzes((previous) => previous.filter((quiz) => quiz.id !== id));
      setStatus("Quiz deleted.");
    } catch (deleteError) {
      setError(
        deleteError instanceof TypeError
          ? "Could not reach the Quizify API. The quiz was not removed from this list."
          : `Could not delete that quiz: ${deleteError.message}`
      );
    } finally {
      deletingIdsRef.current.delete(id);
      setDeletingIds(new Set(deletingIdsRef.current));
    }
  }

  function chooseImportFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) onImport(file);
  }

  return (
    <DashboardShell active="quizzes" pageTitle="My quizzes" onNavigate={onNavigate}>
      <section className="dashboard-page-heading">
        <div>
          <div className="dashboard-eyebrow">YOUR LIBRARY</div>
          <h1>My quizzes</h1>
          <p>Pick up where you left off or bring a new idea to life.</p>
        </div>
        <div className="dashboard-heading-actions">
          <button className="dashboard-button dashboard-button-secondary" type="button" onClick={() => importFileRef.current?.click()}>
            <DashboardIcon name="upload" />
            Import CSV
          </button>
          <input
            ref={importFileRef}
            className="dashboard-file-input"
            type="file"
            accept=".csv,text/csv"
            aria-label="Choose a CSV file to import"
            onChange={chooseImportFile}
          />
          <button className="dashboard-button dashboard-button-primary" type="button" onClick={onCreate}>
            <DashboardIcon name="plus" />
            Create quiz
          </button>
        </div>
      </section>

      {gameError && <div className="dashboard-alert error" role="alert">{gameError}</div>}
      {error && <div className="dashboard-alert error" role="alert">{error}</div>}
      {status && <div className="dashboard-alert dashboard-import-success" role="status">{status}</div>}
      {importFeedback && (
        <div className="dashboard-alert dashboard-import-success" role="status">
          <DashboardIcon name="sparkles" />
          <div>
            <strong>Import complete</strong>
            <span>{importFeedback.message}</span>
            {importFeedback.warnings?.length > 0 && (
              <ul>
                {importFeedback.warnings.slice(0, 8).map((warning, index) => (
                  <li key={index}>{warning}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="dashboard-library-toolbar">
        {!loading && (
          <div className="dashboard-library-count">
            <strong>{quizzes.length}</strong>
            <span>{quizzes.length === 1 ? "quiz in your library" : "quizzes in your library"}</span>
          </div>
        )}
        {!loading && quizzes.length > 0 && (
          <label className="dashboard-search">
            <span className="sr-only">Search quizzes</span>
            <DashboardIcon name="search" />
            <input
              type="search"
              placeholder="Search quizzes"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Search quizzes"
            />
          </label>
        )}
      </div>

      {loading ? (
        <div className="dashboard-empty-state" role="status">Loading your quiz library…</div>
      ) : quizzes.length === 0 ? (
        <div className="dashboard-empty-state">
          <span className="dashboard-empty-icon"><DashboardIcon name="quizzes" /></span>
          <strong>Your first quiz starts here</strong>
          <span>Create a quiz or import a CSV to get your library going.</span>
          <div className="dashboard-empty-actions">
            <button className="dashboard-button dashboard-button-primary" type="button" onClick={onCreate}>
              <DashboardIcon name="plus" />
              Create quiz
            </button>
            <button className="dashboard-button dashboard-button-secondary" type="button" onClick={() => importFileRef.current?.click()}>
              <DashboardIcon name="upload" />
              Import CSV
            </button>
          </div>
        </div>
      ) : filteredQuizzes.length === 0 ? (
        <div className="dashboard-empty-state">
          <span className="dashboard-empty-icon"><DashboardIcon name="search" /></span>
          <strong>No quizzes match “{search}”</strong>
          <span>Try a different title or clear your search.</span>
          <button className="dashboard-button dashboard-button-secondary" type="button" onClick={() => setSearch("")}>
            Clear search
          </button>
        </div>
      ) : (
        <section className="dashboard-quiz-grid" aria-label="Your quizzes">
          {filteredQuizzes.map((quiz, index) => (
            <article className={`dashboard-quiz-card tone-${index % 4}`} key={quiz.id}>
              <div className="dashboard-quiz-card-top">
                <span className="dashboard-quiz-icon"><DashboardIcon name="sparkles" /></span>
                <span className="dashboard-question-count">
                  {quiz.questionCount} question{quiz.questionCount === 1 ? "" : "s"}
                </span>
              </div>
              <div className="dashboard-quiz-card-copy">
                <h2 title={quiz.title}>{quiz.title}</h2>
                <p>Ready when you are.</p>
              </div>
              <div className="dashboard-quiz-card-actions">
                <button
                  className="dashboard-button dashboard-button-primary dashboard-card-play"
                  type="button"
                  onClick={() => onGoLive(quiz.id)}
                >
                  <DashboardIcon name="play" />
                  Go live
                </button>
                <button
                  className="dashboard-icon-button"
                  type="button"
                  onClick={() => onEdit(quiz.id)}
                  aria-label={`Edit ${quiz.title}`}
                  title="Edit quiz"
                >
                  <DashboardIcon name="edit" />
                </button>
                <button
                  className="dashboard-icon-button dashboard-danger-button"
                  type="button"
                  onClick={() => remove(quiz.id)}
                  disabled={deletingIds.has(quiz.id)}
                  aria-label={`Delete ${quiz.title}`}
                  title="Delete quiz"
                >
                  {deletingIds.has(quiz.id) ? "…" : <DashboardIcon name="trash" />}
                </button>
              </div>
            </article>
          ))}
        </section>
      )}
    </DashboardShell>
  );
}
