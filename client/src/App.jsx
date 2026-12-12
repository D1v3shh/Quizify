import React, { useEffect, useState } from "react";
import { socket } from "./socket.js";
import Home from "./screens/Home.jsx";
import HostGame from "./screens/HostGame.jsx";
import PlayerGame from "./screens/PlayerGame.jsx";
import Results from "./screens/Results.jsx";

// Top-level router for the dashboard, host flow, and live player experience.
// If the URL carries a ?pin= (from a scanned QR code), jump straight to Join.
function initialMode() {
  try {
    return new URLSearchParams(window.location.search).get("pin")
      ? "player"
      : "home";
  } catch {
    return "home";
  }
}

export default function App() {
  const [mode, setMode] = useState(initialMode());
  const [pendingImportFile, setPendingImportFile] = useState(null);
  const [connectionState, setConnectionState] = useState(
    socket.connected ? "connected" : "connecting"
  );

  useEffect(() => {
    const restoreSession = (session) => {
      setMode(session.role === "host" ? "host" : "player");
    };
    const connected = () => setConnectionState("connected");
    const disconnected = () => setConnectionState("reconnecting");
    socket.on("session:restored", restoreSession);
    socket.on("connect", connected);
    socket.on("disconnect", disconnected);
    return () => {
      socket.off("session:restored", restoreSession);
      socket.off("connect", connected);
      socket.off("disconnect", disconnected);
    };
  }, []);

  const exitSession = () => {
    socket.clearSession();
    setMode("home");
  };

  const isHostMode = mode === "host" || mode === "host-create" || mode === "host-import";
  const hostInitialPhase = mode === "host-create"
    ? "build"
    : mode === "host-import"
      ? "import"
      : "list";
  const startImport = (file) => {
    setPendingImportFile(file);
    setMode("host-import");
  };
  const screen = isHostMode
    ? (
      <HostGame
        key={mode}
        initialPhase={hostInitialPhase}
        initialImportFile={mode === "host-import" ? pendingImportFile : null}
        onInitialImportFileConsumed={() => setPendingImportFile(null)}
        onExit={exitSession}
        onResults={() => setMode("results")}
      />
    )
    : mode === "player"
      ? <PlayerGame onExit={exitSession} />
      : mode === "results"
        ? <Results
            onExit={() => setMode("home")}
            onQuizzes={() => setMode("host")}
          />
        : <Home
            onHost={() => setMode("host")}
            onCreate={() => setMode("host-create")}
            onImportFile={startImport}
            onJoin={() => setMode("player")}
            onResults={() => setMode("results")}
          />;

  return (
    <>
      {screen}
      {connectionState !== "connected" && (
        <div className={`connection-indicator ${connectionState}`} role="status" aria-live="polite">
          {connectionState === "connecting" ? "Connecting…" : "Reconnecting…"}
        </div>
      )}
    </>
  );
}
