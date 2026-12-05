// cyrix-nav-kit v3.2 for BEMMP: the top-bar half of the shared Cyrix frame.
// The Go to… box (Ctrl+K) and the profile card, ported from KitFrame.tsx
// (Spare, Cyra) without react-router, which BEMMP does not use: its sections
// are state, not routes. Styles are kit-frame.css; colours are the --kf-*
// variables mapped at the end of styles.css.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../data/supabase.js';
import { ROLE_LABEL } from '../data/users.js';

const PORTAL = '/';
const THEME_KEY = 'cyrix.theme';
const CACHE = 'cyrix.switcher.modules';
export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const shortcut = isMac ? '⌘ K' : 'Ctrl K';

/*
 * The sections on screen, for Go to… and the tab title. SideNav is the one
 * component every BEMMP screen with sections renders, so it publishes them
 * here rather than every screen threading its tabs up to the masthead.
 */
let pages = { app: 'BEMMP', tabs: [], active: null, onSelect: null };
const listeners = new Set();
export function setKitPages(next) {
  pages = { ...pages, ...next };
  listeners.forEach((l) => l());
}
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
const usePages = () => useSyncExternalStore(subscribe, () => pages);

/** Tab title, "Cyra · BEMMP · Penalty", kept by whichever screen is showing. */
export function useKitTitle() {
  const p = usePages();
  const here = p.tabs.find((t) => t.id === p.active);
  useEffect(() => {
    document.title = ['Cyra', p.app, here?.label].filter(Boolean).join(' · ');
  }, [p.app, here?.label]);
}

function readTheme() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch { /* fall through */ }
  return 'system';
}

function useOutside(open, close, also) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!ref.current?.contains(e.target) && !also?.current?.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open, close, also]);
  return ref;
}

const initialsOf = (name) => {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
};
const Face = ({ profile }) => (profile?.avatar
  ? <img className="kf-avatar" src={profile.avatar} alt="" />
  : <span className="kf-avatar" aria-hidden="true">{initialsOf(profile?.full_name)}</span>);

let pending = null;
/** The portal's tiles this person holds, asked once per tab and shared with every module. */
function modulesOnce() {
  try {
    const hit = sessionStorage.getItem(CACHE);
    if (hit) return Promise.resolve(JSON.parse(hit));
  } catch { /* fall through */ }
  if (!supabase) return Promise.resolve([]);
  pending ??= supabase.rpc('my_modules').then(({ data }) => {
    const clean = (data ?? []).filter((m) => m && m.path).map((m) => ({ code: m.code, name: m.name, path: m.path, description: m.description ?? null }));
    if (clean.length) { try { sessionStorage.setItem(CACHE, JSON.stringify(clean)); } catch { /* not kept */ } } else pending = null;
    return clean;
  }, () => { pending = null; return []; });
  return pending;
}

function Switcher({ onClose }) {
  const p = usePages();
  const [q, setQ] = useState('');
  const [modules, setModules] = useState(null);
  const [at, setAt] = useState(0);
  const input = useRef(null);
  useEffect(() => {
    input.current?.focus();
    let alive = true;
    void modulesOnce().then((m) => { if (alive) setModules(m); });
    return () => { alive = false; };
  }, []);
  const hits = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const match = (s) => words.every((w) => s.toLowerCase().includes(w));
    const here = p.onSelect
      ? p.tabs.filter((t) => match(`${t.label} ${p.app}`)).map((t) => ({ id: `p:${t.id}`, label: t.label, group: p.app, go: () => { onClose(); p.onSelect(t.id); } }))
      : [];
    const apps = [{ code: 'home', name: 'All apps', path: PORTAL }, ...(modules ?? []).filter((m) => m.code !== 'bemmp')]
      .filter((m) => match(`${m.name} ${m.description ?? ''}`))
      .map((m) => ({
        id: `m:${m.code}`, label: m.name, group: 'Apps',
        // CYRA has its own accounts; the portal's tile does the hand-over, so go through the portal.
        go: () => { onClose(); window.location.assign(m.code === 'cyra' ? '/' : new URL(m.path, window.location.origin).toString()); },
      }));
    return [...here, ...apps];
  }, [q, p, modules, onClose]);
  useEffect(() => { setAt(0); }, [q]);
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(i + 1, hits.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); hits[at]?.go(); }
  };
  return createPortal(
    <div className="kf-switch" role="dialog" aria-modal="true" aria-label="Go to a page or app" onKeyDown={onKey}>
      <div className="kf-scrim" onClick={onClose} />
      <div className="kf-switch-box">
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Go to a page or app…" aria-label="Search pages and apps" />
        <ul>
          {hits.map((h, i) => (
            <li key={h.id}>
              {(i === 0 || hits[i - 1].group !== h.group) && <div className="kf-switch-group">{h.group}</div>}
              <button type="button" className={i === at ? 'is-on' : ''} onMouseMove={() => setAt(i)} onClick={h.go}>{h.label}</button>
            </li>
          ))}
          {!hits.length && <li className="kf-switch-none">Nothing matches.</li>}
          {modules === null && <li className="kf-switch-none">Loading your apps…</li>}
        </ul>
      </div>
    </div>,
    document.body,
  );
}

/** Applies a theme choice the way ThemeToggle does, then tells every listener. */
function applyTheme(t) {
  const dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.classList.toggle('dark', dark);
  try { localStorage.setItem(THEME_KEY, t); } catch { /* still applies for this tab */ }
  // ThemeToggle follows storage events; a same-tab write sends none, so send one.
  try { window.dispatchEvent(new StorageEvent('storage', { key: THEME_KEY, newValue: t })); } catch { /* old browser */ }
}

function ProfileCard({ profile, roleLabel, onSignOut, onSwitcher }) {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState(readTheme);
  const close = useMemo(() => () => setOpen(false), []);
  const cardRef = useRef(null);
  const ref = useOutside(open, close, cardRef);
  // The masthead clips its own overflow (its glass and the animated rule
  // along its foot), so the card is portalled to <body> and pinned under
  // the button instead of hanging out of the header.
  const [at, setAt] = useState(null);
  useEffect(() => {
    if (!open) return undefined;
    setTheme(readTheme());
    const place = () => {
      const r = ref.current?.getBoundingClientRect();
      if (r) setAt({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, ref]);
  const role = roleLabel ?? ROLE_LABEL[profile?.role] ?? profile?.role ?? null;
  return (
    <div ref={ref} className="kf-profile">
      <button type="button" className="kf-me" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="dialog" title="Your profile">
        <span className="kf-me-text">
          <span className="kf-me-name">{profile?.full_name}</span>
          <span className="kf-me-role">{profile?.code ?? role}</span>
        </span>
        <Face profile={profile} />
      </button>
      {open && at && createPortal(
        <div ref={cardRef} className="kf-card kf-card-fixed" style={{ top: at.top, right: at.right }} role="dialog" aria-label="Your profile">
          <div className="kf-card-who">
            <Face profile={profile} />
            <span className="kf-card-text">
              <span className="kf-card-name">{profile?.full_name ?? 'Signed in'}</span>
              <span className="kf-card-sub">{[profile?.code, role].filter(Boolean).join(' · ')}</span>
            </span>
          </div>
          <div className="kf-card-sec">
            <div className="kf-card-label">Theme</div>
            <div className="kf-seg">
              {['light', 'dark', 'system'].map((t) => (
                <button key={t} type="button" aria-pressed={theme === t} className={theme === t ? 'is-on' : ''} onClick={() => { setTheme(t); applyTheme(t); }}>
                  {t === 'light' ? 'Light' : t === 'dark' ? 'Dark' : 'System'}
                </button>
              ))}
            </div>
          </div>
          <div className="kf-card-sec kf-card-links">
            <button type="button" onClick={() => { setOpen(false); onSwitcher(); }}><span>Go to a page or app</span><kbd>{shortcut}</kbd></button>
            <a href={PORTAL}>All apps</a>
            {onSignOut && <button type="button" className="kf-danger" onClick={onSignOut}>Sign out</button>}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

/**
 * Go to… and the profile card, for the right of the masthead. `children`
 * (the theme switch, the module's own buttons) sit between the two, the
 * order every other module's top bar has.
 */
export default function KitAccount({ profile, roleLabel, onSignOut, children }) {
  const [switcher, setSwitcher] = useState(false);
  useKitTitle();
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); setSwitcher(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <>
      <button type="button" className="kf-search" onClick={() => setSwitcher(true)} aria-label="Go to a page or app" title={`Go to a page or app (${shortcut})`}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <span className="kf-search-text">Go to…</span>
        <kbd>{shortcut}</kbd>
      </button>
      {children}
      {profile && <ProfileCard profile={profile} roleLabel={roleLabel} onSignOut={onSignOut} onSwitcher={() => setSwitcher(true)} />}
      {onSignOut && profile && (
        <button type="button" className="kf-icon-btn kf-signout" onClick={onSignOut} title="Sign out" aria-label="Sign out">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M15 17l5-5-5-5M20 12H9M12 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h6" /></svg>
        </button>
      )}
      {switcher && <Switcher onClose={() => setSwitcher(false)} />}
    </>
  );
}
