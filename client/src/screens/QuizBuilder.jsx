import React, { useEffect, useState } from "react";
import { adminFetch } from "../adminApi.js";
import DashboardShell from "../components/DashboardShell.jsx";

// Create or edit a quiz in the browser, then SAVE it to the server so it
// persists across refreshes and restarts. Saving returns to the quiz list.
//   editId (optional) -> load an existing quiz to edit
//   onSaved(quiz)      -> called after a successful save
//   onExit()           -> back without saving

function emptyQuestion() {
  return {
    text: "",
    answers: ["", "", "", ""],
    correctIndex: 0,
    timeLimit: 20,
  };
}

export default function QuizBuilder({ editId, onSaved, onExit, onNavigate }) {
  const [title, setTitle] = useState("");
  const [questions, setQuestions] = useState([emptyQuestion()]);
  const [activeQuestion, setActiveQuestion] = useState(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(!!editId);

  // If editing, load the saved quiz and hydrate the form.
  useEffect(() => {
    if (!editId) return;
    (async () => {
      try {
        const res = await fetch(`/api/quizzes/${editId}`);
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || "Could not load that quiz.");
          return;
        }
        if (data.quiz) {
          setTitle(data.quiz.title);
          // Pad answers back to 4 slots for editing convenience.
          setQuestions(
            data.quiz.questions.map((q) => ({
              text: q.text,
              answers: [...q.answers, "", "", "", ""].slice(0, 4),
              correctIndex: q.correctIndex,
              timeLimit: q.timeLimit,
            }))
          );
        }
      } catch {
        setError("Could not load that quiz.");
      } finally {
        setLoading(false);
      }
    })();
  }, [editId]);

  function updateQuestion(qi, patch) {
    setQuestions((prev) => prev.map((q, i) => (i === qi ? { ...q, ...patch } : q)));
  }

  function updateAnswer(qi, ai, value) {
    setQuestions((prev) =>
      prev.map((q, i) =>
        i === qi
          ? { ...q, answers: q.answers.map((a, j) => (j === ai ? value : a)) }
          : q
      )
    );
  }

  function addQuestion() {
    setActiveQuestion(questions.length);
    setQuestions((prev) => [...prev, emptyQuestion()]);
  }

  function removeQuestion(qi) {
    setActiveQuestion(Math.min(qi, questions.length - 2));
    setQuestions((prev) => prev.filter((_, i) => i !== qi));
  }

  function buildCleanQuiz() {
    const cleaned = [];
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      const text = q.text.trim();
      const answers = q.answers.map((a) => a.trim()).filter((a) => a.length > 0);
      if (!text) {
        setError(`Question ${i + 1} needs text.`);
        return null;
      }
      if (answers.length < 2) {
        setError(`Question ${i + 1} needs at least 2 answers.`);
        return null;
      }
      const correctText = q.answers[q.correctIndex]?.trim();
      const correctIndex = correctText ? answers.indexOf(correctText) : -1;
      if (correctIndex < 0) {
        setError(`Question ${i + 1}: mark a non-empty answer as correct.`);
        return null;
      }
      cleaned.push({ text, answers, correctIndex, timeLimit: q.timeLimit });
    }
    if (cleaned.length === 0) {
      setError("Add at least one question.");
      return null;
    }
    setError("");
    return { title: title.trim() || "My Quiz", questions: cleaned };
  }

  async function save() {
    const quiz = buildCleanQuiz();
    if (!quiz) return;
    setSaving(true);
    try {
      const res = await adminFetch("/api/quizzes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editId ? { ...quiz, id: editId } : quiz),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not save the quiz.");
        return;
      }
      onSaved(data.quiz);
    } catch {
      setError("Could not save the quiz. Is the server running?");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <DashboardShell
        active="quizzes"
        pageTitle={editId ? "Edit quiz" : "Create quiz"}
        onNavigate={onNavigate}
      >
        <div className="dashboard-empty-state" role="status">Loading your quiz…</div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell
      active="quizzes"
      pageTitle={editId ? "Edit quiz" : "Create quiz"}
      onNavigate={onNavigate}
    >
      <section className="card wide dashboard-form-card">
        <div className="row">
          <h1 style={{ fontSize: "1.8rem" }}>{editId ? "Edit quiz" : "Build your quiz"}</h1>
          <span className="spacer" />
          <button className="btn-secondary" onClick={onExit}>
            Back
          </button>
        </div>

        <label>Quiz title</label>
        <input
          type="text"
          placeholder="e.g. Biology Chapter 3"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={120}
        />

        <div className="builder-layout">
          <nav className="question-nav" aria-label="Quiz questions">
            <strong>Questions <span className="badge">{questions.length}</span></strong>
            {questions.map((question, index) => (
              <button
                type="button"
                className={`question-nav-item ${activeQuestion === index ? "active" : ""}`}
                key={index}
                onClick={() => setActiveQuestion(index)}
                aria-current={activeQuestion === index ? "step" : undefined}
              >
                <span>{String(index + 1).padStart(2, "0")}</span>
                <span>{question.text.trim() || "New question"}</span>
              </button>
            ))}
            <button type="button" className="btn-secondary" onClick={addQuestion}>+ Add question</button>
          </nav>

          {questions[activeQuestion] && (() => {
            const q = questions[activeQuestion];
            const qi = activeQuestion;
            return (
              <div className="builder-question builder-editor">
                <div className="row">
                  <span className="badge">Question {qi + 1} of {questions.length}</span>
                  <span className="spacer" />
                  {questions.length > 1 && (
                    <button type="button" className="btn-secondary" onClick={() => removeQuestion(qi)}>Remove question</button>
                  )}
                </div>

                <label htmlFor={`question-${qi}`}>Question text</label>
                <textarea
                  id={`question-${qi}`}
                  placeholder="Type your question"
                  value={q.text}
                  onChange={(e) => updateQuestion(qi, { text: e.target.value })}
                  maxLength={300}
                  rows={2}
                />

                <label>Answer options <span style={{ fontWeight: 500, color: "var(--muted-ink)" }}>— choose the correct answer</span></label>
                {q.answers.map((a, ai) => (
                  <div className={`builder-answer-row ${q.correctIndex === ai ? "answer-correct" : ""}`} key={ai}>
                    <input
                      type="radio"
                      name={`correct-${qi}`}
                      checked={q.correctIndex === ai}
                      onChange={() => updateQuestion(qi, { correctIndex: ai })}
                      aria-label={`Mark answer ${ai + 1} correct`}
                    />
                    <span className={`builder-shape a${ai}`} aria-hidden="true">{["▲", "◆", "●", "■"][ai]}</span>
                    <input
                      type="text"
                      placeholder={`Answer ${ai + 1}${ai > 1 ? " (optional)" : ""}`}
                      value={a}
                      onChange={(e) => updateAnswer(qi, ai, e.target.value)}
                      maxLength={120}
                      aria-label={`Answer ${ai + 1}`}
                    />
                    {q.correctIndex === ai && <span className="correct-label">Correct</span>}
                  </div>
                ))}

                <label htmlFor={`time-limit-${qi}`}>Time limit</label>
                <div className="time-limit-control">
                  <input
                    id={`time-limit-${qi}`}
                    type="range"
                    min={5}
                    max={120}
                    step={5}
                    value={q.timeLimit}
                    onChange={(e) => updateQuestion(qi, { timeLimit: Number(e.target.value) })}
                  />
                  <strong>{q.timeLimit}s</strong>
                </div>

                <div className="question-preview">
                  <span className="badge">PREVIEW</span>
                  <strong>{q.text.trim() || "Your question will appear here"}</strong>
                  <div className="preview-options">
                    {q.answers.map((answer, answerIndex) => answer.trim() && (
                      <span className={`preview-option a${answerIndex} ${q.correctIndex === answerIndex ? "is-correct" : ""}`} key={answerIndex}>
                        <span aria-hidden="true">{["▲", "◆", "●", "■"][answerIndex]}</span>
                        {answer}
                      </span>
                    ))}
                  </div>
                  <span>{q.timeLimit} seconds · {q.answers.filter((answer) => answer.trim()).length} answer options</span>
                </div>
              </div>
            );
          })()}
        </div>

        {error && <div className="error">{error}</div>}

        <div style={{ height: 20 }} />
        <button className="btn-primary" onClick={save} disabled={saving}>
          {saving ? "Saving…" : editId ? "Save changes" : "Save quiz"}
        </button>
      </section>
    </DashboardShell>
  );
}
