import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { adminFetch } from "../adminApi.js";
import DashboardShell from "../components/DashboardShell.jsx";
import DashboardIcon from "../components/DashboardIcon.jsx";
import { previewQuizCsv } from "../csvPreview.js";

const TEMPLATE =
  "question,answer1,answer2,answer3,answer4,correct,timeLimit\n" +
  "What is the capital of France?,London,Paris,Berlin,Madrid,2,20\n" +
  "Which planet is the Red Planet?,Venus,Mars,Jupiter,,2,20\n" +
  "What is 7 x 8?,54,56,62,48,2,15\n";

function readFileText(file) {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("File read failed."));
    reader.readAsText(file);
  });
}

export default function ImportQuiz({
  onImported,
  onExit,
  onNavigate,
  initialFile = null,
  onInitialFileConsumed,
}) {
  const [title, setTitle] = useState("");
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [apiWarnings, setApiWarnings] = useState([]);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef(null);
  const titleEdited = useRef(false);
  const importing = useRef(false);
  const fileReadVersion = useRef(0);
  const initialFileRead = useRef(null);
  const preview = useMemo(
    () => previewQuizCsv(csv, title.trim() || "Imported Quiz"),
    [csv, title]
  );
  const questionCount = preview.quiz?.questions.length || 0;

  const readFile = useCallback(async (file) => {
    const version = ++fileReadVersion.current;
    setError("");
    setApiWarnings([]);
    setCsv("");
    setFileName("");
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setError("Choose a .csv file. Other file types are not supported.");
      return;
    }

    setFileName(file.name);
    if (!titleEdited.current) setTitle(file.name.replace(/\.csv$/i, ""));
    try {
      const contents = (await readFileText(file)).replace(/^\uFEFF/, "");
      if (version === fileReadVersion.current) setCsv(contents);
    } catch {
      if (version === fileReadVersion.current) {
        setFileName("");
        setError("Could not read that file. Try selecting it again.");
      }
    }
  }, []);

  useEffect(() => {
    if (!initialFile || initialFileRead.current === initialFile) return;
    initialFileRead.current = initialFile;
    void readFile(initialFile);
    onInitialFileConsumed?.();
  }, [initialFile, onInitialFileConsumed, readFile]);

  function onFileChange(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) readFile(file);
  }

  function onDrop(event) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) readFile(file);
  }

  function downloadTemplate() {
    const blob = new Blob([TEMPLATE], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "quiz-template.csv";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function doImport() {
    if (importing.current || busy) return;
    setError("");
    setApiWarnings([]);
    if (!csv.trim()) {
      setError("Choose a CSV file or paste CSV rows before importing.");
      return;
    }
    if (!preview.quiz || preview.errors.length > 0) {
      setError("Fix the CSV errors below before importing.");
      return;
    }

    importing.current = true;
    setBusy(true);
    try {
      const response = await adminFetch("/api/quizzes/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.trim() || "Imported Quiz", csv }),
      });

      let data;
      try {
        data = await response.json();
      } catch {
        const contentType = response.headers.get("content-type") || "";
        const endpointMissing = response.status === 404 || !contentType.includes("application/json");
        setError(endpointMissing
          ? "The quiz import API endpoint was not found or did not return JSON. Check the backend deployment."
          : `The server returned an invalid response (HTTP ${response.status}).`
        );
        return;
      }

      if (!response.ok) {
        setError(
          data.error ||
          (response.status === 404
            ? "The quiz import API endpoint was not found. Deploy the backend with the frontend."
            : `The server rejected the import (HTTP ${response.status}).`)
        );
        setApiWarnings(data.warnings || []);
        return;
      }

      onImported(data.quiz, data.warnings || []);
    } catch (requestError) {
      setError(
        requestError instanceof TypeError
          ? "Backend unavailable: couldn't reach the Quizify API. Check the service status and deployment logs."
          : `Could not send the import request: ${requestError.message}`
      );
    } finally {
      importing.current = false;
      setBusy(false);
    }
  }

  return (
    <DashboardShell active="quizzes" pageTitle="Import quiz" onNavigate={onNavigate}>
      <section className="card wide dashboard-form-card dashboard-import-card">
        <div className="dashboard-import-heading">
          <div>
            <div className="dashboard-eyebrow">QUIZ LIBRARY</div>
            <h1>Import a quiz</h1>
            <p>Upload a CSV, review the questions, then add it to your library.</p>
          </div>
          <button className="dashboard-button dashboard-button-secondary" type="button" onClick={onExit}>
            <DashboardIcon name="arrow" className="dashboard-icon-reverse" />
            Back
          </button>
        </div>

        <div className="dashboard-import-format">
          <div>
            <strong>Use the Quizify CSV format</strong>
            <span>question, answer1, answer2, answer3, answer4, correct, timeLimit</span>
            <small>Header is optional. Correct answers use 1–4 or A–D; timeLimit is optional.</small>
          </div>
          <button className="dashboard-button dashboard-button-secondary" type="button" onClick={downloadTemplate}>
            <DashboardIcon name="download" />
            Sample template
          </button>
        </div>

        <label className="dashboard-import-title-label" htmlFor="import-quiz-title">Quiz title</label>
        <input
          id="import-quiz-title"
          type="text"
          placeholder="e.g. History Quiz"
          value={title}
          onChange={(event) => {
            titleEdited.current = true;
            setTitle(event.target.value);
          }}
          maxLength={120}
        />

        <div
          className={`dashboard-import-dropzone ${dragging ? "dragging" : ""} ${fileName ? "has-file" : ""}`}
          onDragEnter={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false);
          }}
          onDrop={onDrop}
        >
          <span className="dashboard-import-drop-icon"><DashboardIcon name="upload" /></span>
          <div className="dashboard-import-drop-copy">
            <strong>{fileName || "Drop your CSV file here"}</strong>
            <span>{fileName ? "File ready to preview" : "or choose a file from your device"}</span>
          </div>
          <input
            ref={fileRef}
            id="import-csv-file"
            className="dashboard-file-input"
            type="file"
            accept=".csv,text/csv"
            aria-label="Choose a CSV file"
            disabled={busy}
            onChange={onFileChange}
          />
          <button
            className="dashboard-button dashboard-button-secondary"
            type="button"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            Browse files
          </button>
          <span className="dashboard-import-file-hint">CSV files only</span>
        </div>

        <label className="dashboard-import-title-label" htmlFor="import-csv-text">Or paste CSV rows</label>
        <textarea
          id="import-csv-text"
          rows={7}
          placeholder={TEMPLATE}
          value={csv}
          disabled={busy}
          onChange={(event) => {
            setCsv(event.target.value);
            setApiWarnings([]);
            setError("");
          }}
          spellCheck="false"
        />

        {error && <div className="dashboard-alert error" role="alert">{error}</div>}
        {csv.trim() && preview.errors.length > 0 && (
          <div className="dashboard-import-validation invalid" role="alert">
            <strong>CSV needs attention</strong>
            <ul>
              {preview.errors.map((message, index) => <li key={index}>{message}</li>)}
            </ul>
          </div>
        )}
        {preview.warnings.length > 0 && (
          <div className="dashboard-import-validation warning" role="status">
            <strong>Some rows will be skipped or adjusted</strong>
            <ul>
              {preview.warnings.slice(0, 8).map((warning, index) => <li key={index}>{warning}</li>)}
              {preview.warnings.length > 8 && <li>And {preview.warnings.length - 8} more…</li>}
            </ul>
          </div>
        )}
        {apiWarnings.length > 0 && (
          <div className="dashboard-import-validation warning" role="status">
            <strong>Server import warnings</strong>
            <ul>
              {apiWarnings.slice(0, 8).map((warning, index) => <li key={index}>{warning}</li>)}
            </ul>
          </div>
        )}

        <section className="dashboard-import-preview" aria-live="polite">
          <div className="dashboard-import-preview-heading">
            <div>
              <div className="dashboard-eyebrow">PREVIEW</div>
              <h2>{title.trim() || "Imported Quiz"}</h2>
            </div>
            <span className="dashboard-question-count">
              {questionCount} question{questionCount === 1 ? "" : "s"}
            </span>
          </div>
          {preview.quiz ? (
            <div className="dashboard-import-question-list">
              {preview.quiz.questions.slice(0, 4).map((question, questionIndex) => (
                <article className="dashboard-import-question" key={`${questionIndex}-${question.text}`}>
                  <div className="dashboard-import-question-label">QUESTION {questionIndex + 1}</div>
                  <strong>{question.text}</strong>
                  <div className="dashboard-import-answer-list">
                    {question.answers.map((answer, answerIndex) => (
                      <span className={question.correctIndex === answerIndex ? "correct" : ""} key={answerIndex}>
                        {answer}
                        {question.correctIndex === answerIndex && <small>Correct</small>}
                      </span>
                    ))}
                  </div>
                  <span className="dashboard-import-time">{question.timeLimit} seconds</span>
                </article>
              ))}
              {questionCount > 4 && (
                <div className="dashboard-import-more">And {questionCount - 4} more questions</div>
              )}
            </div>
          ) : (
            <p className="dashboard-import-preview-empty">Choose or paste a valid CSV to preview its questions.</p>
          )}
        </section>

        <div className="dashboard-import-submit">
          <span>{preview.quiz ? `${questionCount} question${questionCount === 1 ? "" : "s"} ready to import` : "A valid question is required"}</span>
          <button
            className="dashboard-button dashboard-button-primary"
            type="button"
            onClick={doImport}
            disabled={busy || !preview.quiz || preview.errors.length > 0}
          >
            {busy ? "Importing…" : `Import ${questionCount || ""} ${questionCount === 1 ? "question" : "questions"}`}
            {!busy && <DashboardIcon name="arrow" />}
          </button>
        </div>
      </section>
    </DashboardShell>
  );
}
