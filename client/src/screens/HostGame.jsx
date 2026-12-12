import React, { useEffect, useRef, useState } from "react";
import { socket } from "../socket.js";
import { SHAPES } from "../shapes.js";
import QuizBuilder from "./QuizBuilder.jsx";
import MyQuizzes from "./MyQuizzes.jsx";
import ImportQuiz from "./ImportQuiz.jsx";
import QRCode from "../components/QRCode.jsx";

function Leaderboard({ players }) {
  const topThree = players.slice(0, 3);
  const podiumOrder = topThree.length > 1
    ? [topThree[1], topThree[0], topThree[2]].filter(Boolean)
    : topThree;

  return (
    <>
      {topThree.length > 0 && (
        <div className="podium" aria-label="Top three players">
          {podiumOrder.map((player) => {
            const rank = topThree.indexOf(player) + 1;
            return (
              <div className={`podium-place ${rank === 1 ? "first" : rank === 2 ? "second" : "third"}`} key={player.name}>
                <span className="podium-medal" aria-hidden="true">{rank === 1 ? "🥇" : rank === 2 ? "🥈" : "🥉"}</span>
                <strong>{player.name}</strong>
                <span>{player.score.toLocaleString()} pts</span>
              </div>
            );
          })}
        </div>
      )}
      <ol className="leaderboard">
        {players.map((player, index) => (
          <li key={player.name} style={{ animationDelay: `${index * 55}ms` }}>
            <span className="rank">#{index + 1}</span>
            {player.name}
            <span className="score">{player.score.toLocaleString()} pts</span>
          </li>
        ))}
      </ol>
    </>
  );
}

// Host flow phases:
//   "list"     -> MyQuizzes (saved quizzes; Go Live / Edit / Create)
//   "build"    -> QuizBuilder (create new)
//   "edit"     -> QuizBuilder (edit existing)
//   "lobby"    -> show PIN + QR, wait for players
//   "question" -> question is live, players answering
//   "reveal"   -> show correct answer + leaderboard
//   "ended"    -> final leaderboard
export default function HostGame({
  onExit,
  onResults,
  initialPhase = "list",
  initialImportFile = null,
  onInitialImportFileConsumed,
}) {
  const [phase, setPhase] = useState(initialPhase);
  const [editId, setEditId] = useState(null);
  const [pin, setPin] = useState("");
  const [title, setTitle] = useState("");
  const [players, setPlayers] = useState([]);
  const [question, setQuestion] = useState(null);
  const [results, setResults] = useState(null);
  const [finalBoard, setFinalBoard] = useState([]);
  const [answerCount, setAnswerCount] = useState({ answered: 0, total: 0 });
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [gameError, setGameError] = useState("");
  const [importFeedback, setImportFeedback] = useState(null);
  const [libraryImportFile, setLibraryImportFile] = useState(null);
  const timerRef = useRef(null);

  useEffect(() => {
    const restoreSession = (session) => {
      if (session.role !== "host") return;
      setPin(session.pin);
      setTitle(session.title);
      setPlayers(session.players || []);
      setQuestion(session.question);
      setResults(session.results);
      setFinalBoard(session.leaderboard || []);
      setAnswerCount({ answered: session.answers || 0, total: session.total || 0 });
      setPhase(session.phase);
      if (session.phase === "question") {
        if (session.secondsLeft > 0) startTimer(session.secondsLeft);
        else endQuestion();
      }
    };

    socket.on("lobby:update", ({ players }) => setPlayers(players));
    socket.on("answers:count", (c) => setAnswerCount(c));
    socket.on("answers:allIn", () => endQuestion());
    socket.on("question:results", (r) => {
      stopTimer();
      setResults(r);
      setPhase("reveal");
    });
    socket.on("game:ended", ({ leaderboard, resultsSaved }) => {
      stopTimer();
      setFinalBoard(leaderboard);
      setGameError(
        resultsSaved === false
          ? "The game finished, but its results could not be saved. Check persistent storage configuration."
          : ""
      );
      setPhase("ended");
    });
    socket.on("session:restored", restoreSession);

    return () => {
      socket.off("lobby:update");
      socket.off("answers:count");
      socket.off("answers:allIn");
      socket.off("question:results");
      socket.off("game:ended");
      socket.off("session:restored", restoreSession);
      stopTimer();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function stopTimer() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  function startTimer(seconds) {
    stopTimer();
    setSecondsLeft(seconds);
    timerRef.current = setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          stopTimer();
          endQuestion();
          return 0;
        }
        return s - 1;
      });
    }, 1000);
  }

  // Go live with a saved quiz (by id).
  function goLive(quizId) {
    setGameError("");
    socket.emit("host:create", { quizId }, (res) => {
      if (res && res.ok) {
        setPin(res.pin);
        setTitle(res.title);
        setPlayers([]);
        setPhase("lobby");
      } else {
        setGameError(res?.error || "Could not start this game.");
      }
    });
  }

  function nextQuestion() {
    const showQuestion = (q) => {
      setQuestion(q);
      setResults(null);
      setAnswerCount({ answered: 0, total: players.length });
      setPhase("question");
      startTimer(q.timeLimit);
    };
    socket.once("question:show", showQuestion);
    socket.emit("host:next", {}, (res) => {
      if (!res?.ok) setGameError(res?.error || "Could not advance the game.");
      else setGameError("");
      if (!res?.ok || res.ended) socket.off("question:show", showQuestion);
    });
  }

  function endQuestion() {
    socket.emit("host:endQuestion", {}, (response) => {
      if (!response?.ok && response?.error !== "No active question.") {
        setGameError(response?.error || "Could not end the question.");
      }
    });
  }

  function navigateDashboard(destination) {
    if (destination === "overview") onExit();
    if (destination === "quizzes") setPhase("list");
    if (destination === "results") onResults();
  }

  // Join URL for the QR code: same origin, prefilled with the PIN.
  const joinUrl = `${window.location.origin}/?pin=${pin}`;

  // ---- Render per phase ----

  if (phase === "list") {
    return (
      <MyQuizzes
        error={gameError}
        importFeedback={importFeedback}
        onGoLive={goLive}
        onCreate={() => {
          setEditId(null);
          setPhase("build");
        }}
        onImport={(file) => {
          setLibraryImportFile(file);
          setPhase("import");
        }}
        onEdit={(id) => {
          setEditId(id);
          setPhase("edit");
        }}
        onNavigate={navigateDashboard}
      />
    );
  }

  if (phase === "import") {
    return (
      <ImportQuiz
        initialFile={libraryImportFile || initialImportFile}
        onInitialFileConsumed={() => {
          setLibraryImportFile(null);
          onInitialImportFileConsumed?.();
        }}
        onImported={(quiz, warnings) => {
          const questionCount = quiz.questions?.length || quiz.questionCount || 0;
          setImportFeedback({
            message: `"${quiz.title}" imported successfully with ${questionCount} question${questionCount === 1 ? "" : "s"}.`,
            warnings,
          });
          setPhase("list");
        }}
        onExit={() => setPhase("list")}
        onNavigate={navigateDashboard}
      />
    );
  }

  if (phase === "build" || phase === "edit") {
    return (
      <QuizBuilder
        editId={phase === "edit" ? editId : null}
        onSaved={() => setPhase("list")}
        onExit={() => setPhase("list")}
        onNavigate={navigateDashboard}
      />
    );
  }

  if (phase === "lobby") {
    return (
      <div className="screen center">
        <div className="hero-brand"><span className="brand-mark" aria-hidden="true">Q</span> QUIZIFY LIVE</div>
        <h1 className="brand">{title}</h1>
        <p className="subtitle">Players can scan to join or enter your game PIN at Quizify.</p>

        <div className="lobby-join">
          <div className="pin-block">
            <div className="pin-label">YOUR GAME PIN</div>
            <div className="pin-display">{pin}</div>
          </div>
          <div className="qr-block">
            <QRCode text={joinUrl} size={200} />
            <div className="join-url">Scan to join the game</div>
          </div>
        </div>

        <div className="count-pill">
          <span aria-hidden="true">●</span> {players.length} player{players.length === 1 ? "" : "s"} joined
        </div>
        <div className="players-grid">
          {players.map((p) => (
            <span className="player-chip" key={p.name}>
              {p.name}
            </span>
          ))}
        </div>
        {players.length === 0 && <p className="subtitle" style={{ margin: "8px 0 16px" }}>The room is ready — your players will appear here.</p>}
        {gameError && <div className="error">{gameError}</div>}
        <button
          className="btn-primary"
          style={{ maxWidth: 300 }}
          disabled={players.length === 0}
          onClick={nextQuestion}
        >
          Start quiz
        </button>
        <button className="btn-ghost" onClick={() => setPhase("list")}>
          Cancel
        </button>
      </div>
    );
  }

  if (phase === "question" && question) {
    return (
      <div className="screen">
        <div className="question-header">
          <div className="row">
            <span className="count-pill">
              Q{question.index + 1} / {question.total}
            </span>
            <span className="spacer" />
            <span className="count-pill">{answerCount.answered} / {players.length} answered</span>
            <div className={`timer ${secondsLeft <= 5 ? "urgent" : ""}`} aria-label={`${secondsLeft} seconds left`}>{secondsLeft}</div>
          </div>
        </div>
        <div className="question-text">{question.text}</div>
        <div className="answers">
          {question.answers.map((a, i) => (
            <div className={`answer-tile a${i}`} key={i}>
              <span className="shape">{SHAPES[i]}</span>
              {a}
            </div>
          ))}
        </div>
        <div style={{ height: 20 }} />
        {gameError && <div className="error" role="alert">{gameError}</div>}
        <button className="btn-secondary" onClick={endQuestion}>
          Skip / end question
        </button>
      </div>
    );
  }

  if (phase === "reveal" && results && question) {
    const maxAnswers = Math.max(1, ...results.distribution);
    return (
      <div className="screen">
        <div className="hero-brand"><span className="brand-mark" aria-hidden="true">Q</span> ANSWER REVEAL</div>
        <div className="question-text">{question.text}</div>
        <div className="answers">
          {question.answers.map((a, i) => (
            <div
              className={`answer-tile a${i} ${
                i === results.correctIndex ? "correct" : "dim"
              }`}
              key={i}
            >
              <span className="shape">{SHAPES[i]}</span>
              <span className="answer-copy">{a}</span>
              <span className="spacer" />
              <span className="distribution" aria-label={`${results.distribution[i] || 0} answers`}>
                <strong>{results.distribution[i] || 0}</strong>
                <span className="distribution-track">
                  <span style={{ width: `${((results.distribution[i] || 0) / maxAnswers) * 100}%` }} />
                </span>
              </span>
            </div>
          ))}
        </div>

        <h2 style={{ marginTop: 28 }}>Leaderboard</h2>
        <Leaderboard players={results.leaderboard} />

        {gameError && <div className="error" role="alert">{gameError}</div>}
        <button className="btn-primary" style={{ maxWidth: 300 }} onClick={nextQuestion}>
          {question.index + 1 >= question.total ? "Show final results" : "Next question"}
        </button>
      </div>
    );
  }

  if (phase === "ended") {
    return (
      <div className="screen center">
        <div className="confetti" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /><i /></div>
        <div className="hero-brand"><span className="brand-mark" aria-hidden="true">Q</span> GAME COMPLETE</div>
        <h1 className="brand">🏆 Final results</h1>
        {finalBoard[0] && <p className="subtitle">A huge round of applause for {finalBoard[0].name}!</p>}
        {gameError && <div className="error" role="alert">{gameError}</div>}
        <Leaderboard players={finalBoard} />
        <button className="btn-primary" style={{ maxWidth: 300 }} onClick={() => setPhase("list")}>
          Back to my quizzes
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
