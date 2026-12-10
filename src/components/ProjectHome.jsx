import ThemeToggle from './ThemeToggle.jsx';
import { CyraMark } from './CyraMark.jsx';
import KitAccount from './KitAccount.jsx';
import ProjectIcon, { hasProjectIcon } from './ProjectIcon.jsx';

/**
 * The masthead for the screens that are not a contract's dashboard — the
 * project grid and Medtronic. Same brand block and the same account controls,
 * so moving between projects never changes the frame around them.
 */
export function ProjectMasthead({ profile, narrow, sub, right, extra, onSignOut }) {
  return (
    <>
    <header className="masthead">
      <div className="brand">
        <a className="brand-home" href="/" aria-label="All Cyrix modules" title="All Cyrix modules">
          <CyraMark />
        </a>
        <div className="brand-divider" aria-hidden="true" />
        <div className="brand-text">
          <h1>BEMMP Service Dashboard</h1>
          {sub && <div className="sub"><span className="live-dot" aria-hidden="true" />{sub}</div>}
        </div>
      </div>
      <div className="masthead-right">
        {!narrow && right}
        {/* Go to… (Ctrl+K), the theme and the profile card, as in every module (5 Dec). */}
        <KitAccount profile={profile} onSignOut={onSignOut}>
          <ThemeToggle className="icon-toggle" labelClassName="kit-hide" />
          {narrow && extra}
        </KitAccount>
      </div>
    </header>
    {narrow && right && <div className="project-row">{right}</div>}
    </>
  );
}

const TINT = { kl: '#0d9488', ap: '#2563eb', up: '#d97706', mt: '#7c3aed', pm: '#059669', cal: '#ea580c', qt: '#dc2626', ots: '#4f46e5', care360: '#0891b2', c360: '#0891b2', pvt: '#9333ea' };

/**
 * BEMMP's own home: one tile per project assigned, the way the portal shows
 * the modules (the user, 31 Oct: "add sub modules inside bemmp, ie each
 * projects"). Somebody with a single project never sees it — they go straight
 * in — and the project menu's "All projects" brings everybody else back here.
 */
export default function ProjectHome({ projects, onPick, profile, narrow, onSignOut, title = 'Projects', onBack }) {
  return (
    <div className="app">
      <ProjectMasthead profile={profile} narrow={narrow} onSignOut={onSignOut} />
      <main className="project-home">
        {/* The way back to the portal, as the side bar has it inside a project (the user, 31 Oct). */}
        <div className="project-home-head">
          <h2 className="project-home-title">
            {onBack && <button type="button" className="project-home-back" onClick={onBack} aria-label="All projects">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
            </button>}
            {title}
          </h2>
          <a className="project-home-apps" href="/" aria-label="All Cyrix modules">
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8"
                 strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
              <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
              <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
              <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
            </svg>
            Modules
          </a>
        </div>
        <div className="project-grid">
          {projects.map((p, i) => (
            <button
              key={p.id}
              type="button"
              className="project-tile"
              style={{ '--tint': TINT[p.id] ?? 'var(--series-1)', '--i': i }}
              onClick={() => onPick(p.id)}
            >
              <span className={`project-tile-code${p.id === 'mt' ? ' is-brand' : ''}`}>
                {hasProjectIcon(p.id) ? <ProjectIcon id={p.id} /> : p.short}
              </span>
              <span className="project-tile-text">
                <span className="project-tile-name">{p.name}</span>
                {p.rows != null && <span className="project-tile-sub">{p.rows.toLocaleString('en-IN')} tickets</span>}
              </span>
              <svg className="project-tile-go" viewBox="0 0 24 24" width="18" height="18" fill="none"
                   stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 6l6 6-6 6" />
              </svg>
            </button>
          ))}
        </div>
      </main>
    </div>
  );
}
