import React, { useEffect, useState } from "react";
import { socket } from "../socket.js";
import { SHAPES } from "../shapes.js";

// Player flow phases:
//   "join"     -> enter PIN + name
//   "waiting"  -> joined, waiting for host to start / next question
//   "question" -> answer options shown
//   "answered" -> waiting for reveal
//   "result"   -> right/wrong + score
//   "ended"    -> game over
// Read a PIN passed in the URL (?pin=123456) so a QR-code scan prefills it.
function pinFromUrl() {
  try {
    const p = new URLSearchParams(window.location.search).get("pin") || "";
    return p.replace(/\D/g, "").slice(0, 6);
  } catch {
    return "";
  }
}

export default function PlayerGame({ onExit }) {
  const [phase, setPhase] = useState("join");
  const [pin, setPin] = useState(pinFromUrl());
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [question, setQuestion] = useState(null);
  const [result, setResult] = useState(null);
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [message, setMessage] = useState("");
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [selectedAnswer, setSelectedAnswer] = useState(null);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    const restoreSession = (session) => {
      if (session.role !== "player") return;
      setPin(session.pin);
      setName(session.name || "");
      setTitle(session.title || "");
      setQuestion(session.question);
      setResult(session.result);
      setScore(session.score || 0);
      setStreak(session.streak || 0);
      setSecondsLeft(session.secondsLeft || 0);
      setPhase(session.phase === "lobby" ? "waiting" : session.phase);
      setSelectedAnswer(session.phase === "answered" ? true : null);
      setError("");
    };

    socket.on("question:show", (q) => {
      setQuestion(q);
      setResult(null);
      setSelectedAnswer(null);
      setSecondsLeft(q.timeLimit);
      setError("");
      setPhase("question");
    });
    socket.on("player:result", (r) => {
      setResult(r);
      setScore(r.score);
      setStreak(r.streak);
      setPhase("result");
    });
    socket.on("game:ended", () => {
      setPhase("ended");
    });
    socket.on("game:aborted", ({ reason }) => {
      setMessage(reason || "The game ended.");
      setPhase("ended");
    });
    socket.on("session:restored", restoreSession);

    return () => {
      socket.off("question:show");
      socket.off("player:result");
      socket.off("game:ended");
      socket.off("game:aborted");
      socket.off("session:restored", restoreSession);
    };
  }, []);

  useEffect(() => {
    if (phase !== "question" || secondsLeft <= 0) return undefined;
    const timer = window.setTimeout(() => setSecondsLeft((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [phase, secondsLeft]);

  function join() {
    setError("");
    if (pin.length !== 6) {
      setError("Enter the 6-digit game PIN.");
      return;
    }
    if (!name.trim()) {
      setError("Choose a nickname to join.");
      return;
    }
    setJoining(true);
    socket.emit("player:join", { pin: pin.trim(), name: name.trim() }, (res) => {
      if (res && res.ok) {
        setTitle(res.title);
        setPhase("waiting");
      } else {
        setError((res && res.error) || "Could not join.");
      }
      setJoining(false);
    });
  }

  function answer(index) {
    if (selectedAnswer !== null || secondsLeft === 0) return;
    setSelectedAnswer(index);
    socket.emit("player:answer", { answerIndex: index }, (res) => {
      if (res && res.ok) {
        setPhase((current) => current === "question" ? "answered" : current);
      } else {
        setSelectedAnswer(null);
        setError(res?.error || "That answer could not be submitted. Please try again.");
      }
    });
  }

  // ---- Render per phase ----

  if (phase === "join") {
    return (
      <div className="screen center">
        <div className="hero-brand"><span className="brand-mark" aria-hidden="true">Q</span> Quizify</div>
        <h1 className="brand">Ready to play?</h1>
        <p className="subtitle">Enter the game PIN and pick a name to jump in.</p>
        <div className="card">
          <label htmlFor="game-pin">Game PIN</label>
          <input
            id="game-pin"
            type="text"
            inputMode="numeric"
            placeholder="123456"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
            maxLength={6}
            autoComplete="one-time-code"
            aria-describedby="pin-hint"
          />
          <small id="pin-hint" style={{ color: "var(--muted-ink)" }}>Ask your host for the six-digit PIN.</small>
          <label htmlFor="player-name">Your nickname</label>
          <input
            id="player-name"
            type="text"
            placeholder="What should we call you?"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={20}
            onKeyDown={(e) => e.key === "Enter" && pin && name && join()}
          />
          {error && <div className="error">{error}</div>}
          <div style={{ height: 16 }} />
          <button className="btn-primary" disabled={joining || pin.length !== 6 || !name.trim()} onClick={join}>
            {joining ? "Joining…" : "Join game"}
          </button>
          <button className="btn-secondary" style={{ width: "100%", marginTop: 10 }} onClick={onExit}>
            Back
          </button>
        </div>
      </div>
    );
  }

  if (phase === "waiting") {
    return (
      <div className="screen center">
        <div className="hero-brand"><span className="brand-mark" aria-hidden="true">Q</span> Quizify</div>
        <h1 className="brand">You're in!</h1>
        <p className="subtitle">{title}</p>
        <div className="big-status">Get ready to play<span className="loading-dots" aria-hidden="true">…</span></div>
        <p className="subtitle">The host will start the first question soon.</p>
        <span className="player-chip">{name} · {score.toLocaleString()} pts</span>
      </div>
    );
  }

  if (phase === "question" && question) {
    return (
      <div className="screen">
        <div className="question-header">
          <div className="row">
            <span className="count-pill">Q{question.index + 1} / {question.total}</span>
            <span className="count-pill">{score.toLocaleString()} pts</span>
            <span className="spacer" />
            <div className={`timer ${secondsLeft <= 5 ? "urgent" : ""}`} aria-label={`${secondsLeft} seconds left`}>{secondsLeft}</div>
          </div>
        </div>
        <div className="question-text">{question.text}</div>
        <div className="answers">
          {question.answers.map((a, i) => (
            <button
              className={`answer-tile a${i} ${selectedAnswer === i ? "selected" : ""}`}
              key={i}
              onClick={() => answer(i)}
              disabled={selectedAnswer !== null || secondsLeft === 0}
              aria-pressed={selectedAnswer === i}
            >
              <span className="shape">{SHAPES[i]}</span>
              {a}
            </button>
          ))}
        </div>
        {error && <div className="error" role="alert">{error}</div>}
      </div>
    );
  }

  if (phase === "answered") {
    return (
      <div className="screen center">
        <div className="big-status">Answer locked in <span aria-hidden="true">✓</span></div>
        <p className="subtitle">Nice one, {name}. You have {score.toLocaleString()} points{streak > 1 ? ` and a ${streak}-answer streak` : ""}. Waiting for the other players…</p>
        <div className="player-chip">Your answer is in</div>
      </div>
    );
  }

  if (phase === "result" && result) {
    return (
      <div className="screen center">
        <div className="big-status">
          {!result.answered
            ? "Time's up — no answer"
            : result.correct
            ? "Correct! 🎉"
            : "Wrong ✗"}
        </div>
        {result.correct && result.streak > 1 && (
          <div className="count-pill">🔥 {result.streak} in a row</div>
        )}
        <h2 style={{ marginTop: 20 }}>Your score</h2>
        <div className="pin-display" style={{ maxWidth: 340 }}>{result.score.toLocaleString()} <span style={{ fontSize: ".42em", letterSpacing: 0 }}>pts</span></div>
        <p className="subtitle">Waiting for the next question…</p>
      </div>
    );
  }

  if (phase === "ended") {
    return (
      <div className="screen center">
        <div className="hero-brand"><span className="brand-mark" aria-hidden="true">Q</span> GAME COMPLETE</div>
        <h1 className="brand">Game over</h1>
        {message && <p className="subtitle">{message}</p>}
        <p className="subtitle">Thanks for playing, {name}!</p>
        <button className="btn-primary" style={{ maxWidth: 260 }} onClick={onExit}>
          Back to home
        </button>
      </div>
    );
  }

  return (
    <div className="screen center">
      <p>Loading…</p>
    </div>
  );
}
