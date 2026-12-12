import React, { useState } from "react";
import DashboardIcon from "./DashboardIcon.jsx";

const navigation = [
  { id: "overview", label: "Overview", icon: "overview" },
  { id: "quizzes", label: "My quizzes", icon: "quizzes" },
  { id: "results", label: "Game history", icon: "results" },
];

export default function DashboardShell({
  active,
  pageTitle,
  onNavigate,
  children,
}) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  function navigate(destination) {
    setMobileNavOpen(false);
    onNavigate?.(destination);
  }

  return (
    <div className="dashboard-theme">
      <div className={`dashboard-shell ${mobileNavOpen ? "mobile-nav-open" : ""}`}>
        <aside id="dashboard-sidebar" className="dashboard-sidebar" aria-label="Main navigation">
          <a
            className="dashboard-brand"
            href="/"
            onClick={(event) => {
              event.preventDefault();
              navigate("overview");
            }}
          >
            <span className="dashboard-brand-mark">Q</span>
            <span className="dashboard-brand-name">Quizify</span>
          </a>

          <div className="dashboard-sidebar-label">WORKSPACE</div>
          <nav className="dashboard-navigation">
            {navigation.map((item) => (
              <button
                className={`dashboard-nav-link ${active === item.id ? "active" : ""}`}
                type="button"
                key={item.id}
                onClick={() => navigate(item.id)}
                aria-current={active === item.id ? "page" : undefined}
                title={item.label}
              >
                <DashboardIcon name={item.icon} />
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          <div className="dashboard-sidebar-footer">
            <div className="dashboard-sidebar-tip-icon">
              <DashboardIcon name="sparkles" />
            </div>
            <strong>Make it memorable</strong>
            <span>Great quizzes turn good questions into great moments.</span>
          </div>
        </aside>

        <div className="dashboard-main">
          <header className="dashboard-topbar">
            <button
              className="dashboard-menu-toggle"
              type="button"
              aria-label={mobileNavOpen ? "Close navigation" : "Open navigation"}
              aria-expanded={mobileNavOpen}
              aria-controls="dashboard-sidebar"
              onClick={() => setMobileNavOpen((open) => !open)}
            >
              <DashboardIcon name="menu" />
            </button>
            <div className="dashboard-breadcrumb">
              <span>Workspace</span>
              <DashboardIcon name="arrow" />
              <strong>{pageTitle}</strong>
            </div>
            <div className="dashboard-account">
              <span className="dashboard-account-copy">
                <strong>Host workspace</strong>
                <span>Quizify</span>
              </span>
              <span className="dashboard-avatar" aria-hidden="true">Q</span>
            </div>
          </header>

          <main className="dashboard-content">{children}</main>
        </div>

        {mobileNavOpen && (
          <button
            className="dashboard-nav-backdrop"
            type="button"
            aria-label="Close navigation"
            onClick={() => setMobileNavOpen(false)}
          />
        )}
      </div>
    </div>
  );
}
