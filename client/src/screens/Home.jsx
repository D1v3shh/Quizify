import React from "react";

export default function Home({ onHost, onJoin, onResults }) {
  return (
    <main className="screen">
      <section className="hero">
        <div className="hero-copy">
          <div className="hero-brand">
            <span className="brand-mark" aria-hidden="true">Q</span>
            Quizify
          </div>
          <h1 className="hero-title">
            Make learning
            <br />
            <span>come alive.</span>
          </h1>
          <p>
            Turn any topic into a live quiz. Bring everyone together, spark a
            little friendly competition, and make every answer count.
          </p>
          <div className="hero-actions">
            <button className="btn-primary" onClick={onHost}>Host a quiz <span aria-hidden="true">↗</span></button>
            <button className="btn-secondary" onClick={onJoin}>Join a game</button>
            <button className="btn-ghost" onClick={onResults}>Past results</button>
          </div>
        </div>
        <div className="hero-visual" aria-hidden="true">
          <span className="geo geo-star">✦</span>
          <span className="geo geo-circle">●</span>
          <span className="geo geo-diamond">◆</span>
          <div className="quiz-art">
            <div className="art-card">
              <span className="art-spark">💡</span>
              <strong>Ready, set, quiz!</strong>
              <div className="art-options"><i /><i /><i /><i /></div>
            </div>
          </div>
        </div>
      </section>
      <div className="home-footer">A little competition. A lot of learning.</div>
    </main>
  );
}
