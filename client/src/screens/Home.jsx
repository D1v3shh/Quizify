import React, { useRef } from "react";
import DashboardShell from "../components/DashboardShell.jsx";
import DashboardIcon from "../components/DashboardIcon.jsx";

export default function Home({ onHost, onJoin, onResults, onCreate, onImportFile }) {
  const importFileRef = useRef(null);

  function navigate(destination) {
    if (destination === "quizzes") onHost();
    if (destination === "results") onResults();
  }

  function onImportFileChange(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) onImportFile(file);
  }

  return (
    <DashboardShell active="overview" pageTitle="Overview" onNavigate={navigate}>
      <section className="dashboard-welcome">
        <div>
          <div className="dashboard-eyebrow">YOUR QUIZIFY WORKSPACE</div>
          <h1>Make learning<br className="desktop-break" /> a little more lively.</h1>
          <p>Build a quiz, bring everyone together, and make every answer count.</p>
        </div>
        <div className="dashboard-welcome-actions">
          <button className="dashboard-button dashboard-button-primary" type="button" onClick={onCreate}>
            <DashboardIcon name="plus" />
            Create quiz
          </button>
          <button
            className="dashboard-button dashboard-button-secondary"
            type="button"
            onClick={() => importFileRef.current?.click()}
          >
            <DashboardIcon name="upload" />
            Import CSV
          </button>
          <input
            ref={importFileRef}
            className="dashboard-file-input"
            type="file"
            accept=".csv,text/csv"
            aria-label="Choose a CSV file to import"
            onChange={onImportFileChange}
          />
        </div>
      </section>

      <section className="dashboard-feature-card" aria-label="Create and host a quiz">
        <div className="dashboard-feature-copy">
          <span className="dashboard-feature-label">
            <DashboardIcon name="sparkles" />
            CREATE &amp; HOST
          </span>
          <h2>Your next great quiz starts here.</h2>
          <p>Turn your questions into a live game your whole room can enjoy.</p>
          <div className="dashboard-feature-actions">
            <button className="dashboard-button dashboard-button-primary" type="button" onClick={onCreate}>
              Start creating
              <DashboardIcon name="arrow" />
            </button>
            <button className="dashboard-button dashboard-button-subtle" type="button" onClick={onHost}>
              Browse quiz library
            </button>
          </div>
        </div>
        <div className="dashboard-feature-art" aria-hidden="true">
          <div className="dashboard-art-orbit dashboard-art-orbit-one" />
          <div className="dashboard-art-orbit dashboard-art-orbit-two" />
          <div className="dashboard-art-tile dashboard-art-tile-back">
            <span />
            <span />
            <span />
          </div>
          <div className="dashboard-art-tile dashboard-art-tile-front">
            <DashboardIcon name="bolt" />
            <div className="dashboard-art-lines">
              <span />
              <span />
            </div>
            <div className="dashboard-art-options"><i /><i /><i /><i /></div>
          </div>
          <span className="dashboard-art-spark dashboard-art-spark-one">✦</span>
          <span className="dashboard-art-spark dashboard-art-spark-two">✧</span>
        </div>
      </section>

      <div className="dashboard-section-heading">
        <div>
          <div className="dashboard-eyebrow">QUICK ACTIONS</div>
          <h2>Where to next?</h2>
        </div>
      </div>

      <section className="dashboard-action-grid" aria-label="Quick actions">
        <button className="dashboard-action-card" type="button" onClick={onHost}>
          <span className="dashboard-action-icon purple"><DashboardIcon name="quizzes" /></span>
          <span className="dashboard-action-copy">
            <strong>My quizzes</strong>
            <span>Manage, edit, or host your quiz library.</span>
          </span>
          <DashboardIcon name="arrow" className="dashboard-action-arrow" />
        </button>
        <button className="dashboard-action-card" type="button" onClick={onJoin}>
          <span className="dashboard-action-icon blue"><DashboardIcon name="play" /></span>
          <span className="dashboard-action-copy">
            <strong>Join a game</strong>
            <span>Jump into a live quiz with a game PIN.</span>
          </span>
          <DashboardIcon name="arrow" className="dashboard-action-arrow" />
        </button>
        <button className="dashboard-action-card" type="button" onClick={onResults}>
          <span className="dashboard-action-icon amber"><DashboardIcon name="results" /></span>
          <span className="dashboard-action-copy">
            <strong>Game history</strong>
            <span>Review past games and download results.</span>
          </span>
          <DashboardIcon name="arrow" className="dashboard-action-arrow" />
        </button>
      </section>
    </DashboardShell>
  );
}
