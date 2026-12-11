import React, { useEffect, useState } from "react";
import { socket } from "./socket.js";
import Home from "./screens/Home.jsx";
import HostGame from "./screens/HostGame.jsx";
import PlayerGame from "./screens/PlayerGame.jsx";
import Results from "./screens/Results.jsx";

// Top-level router. Keeps things simple with a small state machine:
//   "home"   -> choose to host or join
//   "host"   -> build quiz + run the game
//   "player" -> join with PIN + play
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

  const screen = mode === "host"
    ? <HostGame onExit={exitSession} />
    : mode === "player"
      ? <PlayerGame onExit={exitSession} />
      : mode === "results"
        ? <Results onExit={() => setMode("home")} />
        : <Home
            onHost={() => setMode("host")}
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
