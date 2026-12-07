import { useEffect, useRef, useState } from 'react';
import { setKitPages } from './KitAccount.jsx';

/**
 * Vertical navigation: a rail of icons, with the section names on demand.
 *
 * The tabs were a horizontal strip, which on this dashboard cost a whole band of
 * the first screen and could not grow: six labels already filled the width, and
 * the strip scrolled sideways on a laptop. Down the side they cost a rail.
 *
 * Opening it **widens the column** and the work moves over to make room, rather
 * than the names floating over the figures. A panel over the dashboard covers
 * exactly the tiles somebody opened the nav to navigate away from, and a number
 * half-hidden behind chrome is worse than a number off the edge of the screen.
 *
 * Since 5 Dec it follows the shared Cyrix side menu (cyrix-nav-kit v3.2):
 * Expanded, Collapsed or Expand on hover, picked from "Side menu" at its foot
 * and kept in localStorage `cyrix.nav`, which every module on app.cyrix.in
 * shares. Expanded widens the column as before; Expand on hover floats the
 * names over the page for as long as the pointer is on the rail, because a
 * column that resized under a passing mouse would shove every figure about.
 * A press on its empty space still flips Expanded and Collapsed.
 *
 * The account (who, theme, sign out) moved up to the masthead's profile card
 * with the rest of the frame, so the foot is the data upload and the way out.
 *
 * The width lives on the root as `--nav-w` because the shell's grid is sized
 * from it, and the attribute set here is what the stylesheet transitions.
 */

/*
 * Below 860px there is no rail at all — the sections become a horizontal strip,
 * where "open" means nothing. Every auto-close is gated on this so the strip is
 * never subject to rules written for a column that is not on screen.
 */
const HAS_RAIL = '(min-width: 861px)';

/** One 24px stroke icon per tab, in the same visual weight as the rest of the UI. */
const ICONS = {
  dashboard: <><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></>,
  calls: <><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M7.5 9h9M7.5 13h6" /></>,
  repeats: <><path d="M4 10a6 6 0 0 1 6-6h7" /><path d="M14 1.5 17.5 4 14 6.5" /><path d="M20 14a6 6 0 0 1-6 6H7" /><path d="M10 17.5 6.5 20 10 22.5" /></>,
  performance: <><path d="M3 17l5-6 4 4 5-8 4 5" /></>,
  money: <><path d="M7 5h10M7 9h10M8 5c4 0 6 1.6 6 4s-2 4-6 4h-1l7 6" /></>,
  // A sheet with a table on it: the Care 360 Report (26 Nov).
  report: <><path d="M6 3h9l4 4v14H6z" /><path d="M14 3v5h5" /><path d="M9 12h7M9 15.5h7M9 19h4" /></>,
  uptime: <><path d="M3 12h4l2.5-6 4 12 2.5-6H21" /></>,
  accounts: <><circle cx="12" cy="8" r="3.4" /><path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></>,
  checklist: <><rect x="5" y="4" width="14" height="17" rx="2.5" /><path d="M9 4.5V3h6v1.5" /><path d="M8.5 12.5l2.3 2.3 4.7-4.8" /></>,
  /* Quotation tracker (Quotation.jsx). */
  todo: <><circle cx="12" cy="12" r="8.5" /><path d="M8 12.5l2.7 2.7L16 9.8" /></>,
  requests: <><path d="M6 3.5h8l4 4V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z" /><path d="M14 3.5V8h4" /><path d="M9 12.5h6M9 16h4" /></>,
  new: <><circle cx="12" cy="12" r="8.5" /><path d="M12 8v8M8 12h8" /></>,
  stock: <><path d="M3.5 8 12 4l8.5 4v8.5L12 20.5 3.5 16.5z" /><path d="M3.5 8 12 12l8.5-4M12 12v8.5" /></>,
  tat: <><circle cx="12" cy="13" r="7.5" /><path d="M12 9v4l2.5 2M9.5 3h5" /></>,
  quotations: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" /><path d="M9 12h6M9 16h4" /></>,
  templates: <><rect x="3.5" y="3.5" width="17" height="17" rx="2" /><path d="M3.5 9h17M9 9v11.5" /></>,
  hospitals: <><rect x="4" y="5" width="16" height="15.5" rx="1.5" /><path d="M12 9v6M9 12h6" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" /></>,
};

const NAV_KEY = 'cyrix.nav';
const MODES = [
  { id: 'open', label: 'Expanded' },
  { id: 'folded', label: 'Collapsed' },
  { id: 'hover', label: 'Expand on hover' },
];
const isMode = (v) => v === 'open' || v === 'folded' || v === 'hover';
function readMode() {
  try {
    const v = localStorage.getItem(NAV_KEY);
    if (isMode(v)) return v;
  } catch { /* storage blocked */ }
  return window.innerWidth < 1280 ? 'folded' : 'open';
}

export default function SideNav({
  // onSignOut, signedIn, profile and roleLabel are still passed by every
  // screen; the masthead's profile card uses them now.
  tabs, active, onSelect, onUpload,
  /**
   * False on a phone, where the rail is a strip along the bottom and the
   * account controls live in the header instead — the same place Spare
   * keeps them at that width. They are rendered once either way: two
   * copies of the theme switch would each hold their own idea of the
   * current theme, and the hidden one would be wrong the moment the
   * visible one was pressed.
   */
  showAccountControls = true,
}) {
  /*
   * A switch (the user, 14 Nov: "on click the collapse arrow only it should go, like a switch"): only the arrow
   * opens or closes it, nothing else, and the choice is kept for the next visit.
   */
  const [mode, setModeRaw] = useState(readMode);
  const [hovering, setHovering] = useState(false);
  const [menu, setMenu] = useState(false);
  const setMode = (m) => {
    try { localStorage.setItem(NAV_KEY, m); } catch { /* still applies for this tab */ }
    setModeRaw(m);
    if (m !== 'hover') setHovering(false);
  };
  // Another module, in another tab, changing the shared choice.
  useEffect(() => {
    const onStorage = (e) => { if (e.key === NAV_KEY && isMode(e.newValue)) setModeRaw(e.newValue); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const peek = mode === 'hover' && (hovering || menu);
  const open = mode === 'open' || peek;
  const setOpen = (v) => setMode((typeof v === 'function' ? v(mode === 'open') : v) ? 'open' : 'folded');
  const navRef = useRef(null);
  const menuRef = useRef(null);

  // Clicking away or Escape closes the mode menu.
  useEffect(() => {
    if (!menu) return undefined;
    const onDown = (e) => { if (!menuRef.current?.contains(e.target)) setMenu(false); };
    const onKey = (e) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [menu]);

  // Go to… (Ctrl+K) and the tab title read the sections from here.
  useEffect(() => {
    setKitPages({ tabs, active, onSelect });
  }, [tabs, active, onSelect]);
  useEffect(() => () => setKitPages({ tabs: [], active: null, onSelect: null }), []);

  /*
   * How tall the rail can be without hanging off the screen.
   *
   * The account group is pinned to the foot of the column, so the column
   * needs a height to pin it against — and the viewport height is the wrong
   * one. The
   * masthead scrolls away above the rail, so at rest the rail starts that
   * much lower and a viewport-tall column runs off the bottom, taking the
   * toggle with it.
   *
   * Measured from where the rail actually begins in the document, which is
   * the height that fits at rest. Once it sticks there is more room than
   * this and the group sits a little above the bottom edge instead — the
   * safe direction to be wrong in, because a foot slightly high is a foot
   * you can still see.
   *
   * Resize only, deliberately: the number is a worst case and does not
   * change as the page scrolls, so there is nothing to recompute on a
   * scroll listener that would read layout on every frame.
   */
  useEffect(() => {
    const el = navRef.current;
    if (!el) return undefined;

    const measure = () => {
      if (!window.matchMedia(HAS_RAIL).matches) {
        el.style.removeProperty('--rail-h');
        return;
      }
      // Distance from the top of the document, so it does not move with the
      // scroll position it is being measured at.
      const fromTop = el.getBoundingClientRect().top + window.scrollY;
      // A floor, so a short window cannot collapse the column to nothing.
      const h = Math.max(280, window.innerHeight - fromTop - 20);
      el.style.setProperty('--rail-h', `${h}px`);
    };

    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  /*
   * The shell's grid column is sized from this, so the width lives on the root
   * rather than being threaded through every layout rule. The rail is the
   * absence of the attribute, which is what lets the first paint be correct
   * without anything having to be stamped ahead of it.
   */
  useEffect(() => {
    // Only Expanded widens the column; a hover peek floats over it.
    document.documentElement.dataset.nav = mode === 'open' ? 'full' : 'rail';
  }, [mode]);

  /*
   * Open, it is only as wide as this page's longest section name needs (the user, 14 Nov: "does this much width
   * needed?"): the Quotation tracker's "Stock register" wants about 165px, BEMMP's "FTFR and Closure TAT" the old 208.
   * The labels are always laid out (only faded), so they can be measured shut or open.
   */
  useEffect(() => {
    const el = navRef.current;
    if (!el) return undefined;
    const fit = () => {
      const items = el.querySelectorAll('.sidenav-list .sidenav-item');
      let need = 0;
      for (const it of items) {
        const label = [...it.querySelectorAll('.sidenav-label')].find((x) => getComputedStyle(x).display !== 'none');
        if (!label) continue;
        const pad = parseFloat(getComputedStyle(it).paddingRight) || 0;
        need = Math.max(need, label.getBoundingClientRect().right - it.getBoundingClientRect().left + pad + 1);
      }
      if (need) document.documentElement.style.setProperty('--nav-full', `${Math.ceil(Math.min(208, Math.max(150, need + 4)))}px`);
    };
    fit();
    document.fonts?.ready?.then(fit);
    return () => document.documentElement.style.removeProperty('--nav-full');
  }, [tabs]);

  /*
   * Working in the page closes the panel.
   *
   * `pointerdown` rather than `click`, so it is already on its way out as the
   * press lands rather than a frame after whatever was pressed has responded.
   * Nothing is swallowed — the event runs its normal course.
   *
   * The width is tested inside the handler rather than when the listener is
   * attached: a window dragged from phone width to desktop while the panel was
   * open would otherwise keep a listener that had already decided it did not
   * apply.
   */

  /*
   * Picking a section deliberately does *not* close it.
   *
   * It used to, and that made the names unusable for the thing they are for:
   * moving between sections. Open the nav to read the labels, press Penalty, and
   * it shut — so comparing two sections meant reopening it every single time.
   * A press on a nav item is somebody *using* the nav, not finishing with it.
   *
   * Only the arrow closes it (14 Nov).
   */
  // A second press on the open section folds the rail, like the arrow (the user, 28 Nov).
  const select = (id) => {
    if (id === active && mode !== 'hover' && window.matchMedia(HAS_RAIL).matches) { setOpen((v) => !v); return; }
    onSelect(id);
  };

  const modulesLink = (
<a
            className="sidenav-item sidenav-apps"
            href="/"
            title="All apps"
            aria-label="All apps"
          >
            <svg
              viewBox="0 0 24 24" width="18" height="18" fill="none"
              stroke="currentColor" strokeWidth="1.7"
              strokeLinecap="round" strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
              <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
              <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
              <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
            </svg>
            <span className="sidenav-label">All apps</span>
          </a>
  );
  const modulesCell = <li className="sidenav-apps-cell">{modulesLink}</li>;

  return (
    <nav
      ref={navRef}
      className={`sidenav${open ? ' is-open' : ''}${peek ? ' is-peek' : ''}`}
      aria-label="Sections"
      onPointerEnter={(e) => { if (mode === 'hover' && e.pointerType === 'mouse') setHovering(true); }}
      onPointerLeave={() => setHovering(false)}
      // The empty space flips Expanded and Collapsed (the user, 14 Nov); controls keep their own job.
      onClick={(e) => {
        if (!window.matchMedia(HAS_RAIL).matches || mode === 'hover') return
        if (e.target.closest('a, button, input, select, label, [role="button"], [role="menu"]')) return
        setOpen((v) => !v)
      }}
    >
      <ul className="sidenav-list">
        {tabs.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              className="sidenav-item"
              style={{ '--ic': `var(--nav-${t.id}, var(--text-secondary))` }}
              aria-current={active === t.id ? 'page' : undefined}
              // The label is clipped away in the rail but must still reach a
              // screen reader and a hover.
              title={t.label}
              aria-label={t.label}
              onClick={() => select(t.id)}
            >
              {/* The icon carries the section's own colour — the same hue the
                  charts use for that measure, so the rail teaches the palette
                  rather than inventing a second one. Only the icon: a coloured
                  label would make six competing headings.

                  It sits at the same x in both states, which is why the panel
                  appears to grow out from behind it instead of shunting it. */}
              <svg
                viewBox="0 0 24 24" width="18" height="18" fill="none"
                stroke={`var(--nav-${t.id})`} strokeWidth="1.7"
                strokeLinecap="round" strokeLinejoin="round"
                aria-hidden="true"
              >
                {ICONS[t.id]}
              </svg>
              {/* Both names ship and CSS picks one: the rail has room for
                  "FTFR and Closure TAT", a phone cell has room for "FTFR".
                  aria-label above already carries the full one either way. */}
              <span className="sidenav-label sidenav-full">{t.label}</span>
              <span className="sidenav-label sidenav-short">{t.short ?? t.label}</span>
            </button>
          </li>
        ))}

        {/* On a phone the way out stays in the strip; on the rail it sits in the foot. */}
        {!showAccountControls && modulesCell}
      </ul>

      {/*
        The data upload, the way out and the side-menu choice. Who is signed
        in, the theme and signing out live in the masthead's profile card,
        where every other module keeps them (5 Dec). Separated by a rule:
        the sections above are a list you move through and these are not.
      */}
      {showAccountControls && (
      <div className="sidenav-foot">
        {onUpload && (
          <button
            type="button"
            className="sidenav-item"
            onClick={onUpload}
            title={open ? undefined : 'Load a TM export from this device'}
            aria-label="Load a TM export from this device"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none"
                 stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
                 aria-hidden="true">
              <path d="M12 15V4M8 8l4-4 4 4" />
              <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
            </svg>
            <span className="sidenav-label">Data</span>
          </button>
        )}

        {modulesLink}

        <div className="sidenav-mode" ref={menuRef}>
          <button
            type="button"
            className="sidenav-item"
            aria-haspopup="menu"
            aria-expanded={menu}
            title={`Side menu: ${MODES.find((m) => m.id === mode)?.label}`}
            aria-label="Side menu"
            onClick={() => setMenu((v) => !v)}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none"
                 stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
                 aria-hidden="true">
              <rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M9.5 4.5v15" />
            </svg>
            <span className="sidenav-label">Side menu</span>
          </button>
          {menu && (
            <div className="kf-menu" role="menu" aria-label="Side menu">
              <div className="kf-menu-head">Side menu</div>
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={mode === m.id}
                  className="kf-menu-item"
                  onClick={() => { setMode(m.id); setMenu(false); }}
                >
                  <span className="kf-menu-tick" aria-hidden="true">{mode === m.id ? '✓' : ''}</span>
                  {m.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      )}

    </nav>
  );
}
