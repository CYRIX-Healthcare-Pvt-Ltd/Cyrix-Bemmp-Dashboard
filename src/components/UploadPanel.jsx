import { useCallback, useEffect, useRef, useState } from 'react';
import { STATES, detectState } from '../../shared/schema.mjs';
import { deleteUpload, getUpload, listUploads, putUpload } from '../data/uploads.js';
import { fetchSharedDataset, publishDataset } from '../data/datasets.js';
import { mergeUp } from '../../shared/upMerge.mjs';
import { isConfigured, supabase } from '../data/supabase.js';
import { publishAssets, readAssetFile } from '../data/assetMaster.js';
import { klPmStatus, uploadKlPm } from '../data/klPm.js';

/** Runs one workbook through the parser worker, reporting progress. */
function parseInWorker(file, stateId, onProgress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL('../workers/parse.worker.js', import.meta.url),
      { type: 'module' },
    );
    worker.onmessage = (e) => {
      const msg = e.data;
      if (msg.type === 'progress') { onProgress(msg); return; }
      worker.terminate();
      if (msg.type === 'done') resolve({ buffer: msg.buffer, meta: msg.meta });
      else reject(new Error(msg.message));
    };
    worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message)); };
    worker.postMessage({ file, stateId });
  });
}

/**
 * " by Kevin Raju (E1427)", or nothing at all.
 *
 * Everybody sees the same shared export and nobody could see whose it
 * was: the uuid was recorded but `profile` is readable only for your own
 * row, so a colleague's id resolves to nothing in anybody else's
 * browser. The name and code now travel with the publish — copied at the
 * time rather than looked up, so the label stays right when somebody is
 * renamed and survives them leaving, which is when whose file this was
 * matters most.
 *
 * Empty for anything published before that, and for an account with no
 * profile behind it. "Shared" on its own is the truth there; a guess
 * would not be.
 */
function sharedBy(pub) {
  const name = (pub?.uploaded_by_name ?? '').trim();
  if (!name) return ' with the team';
  const code = (pub?.uploaded_by_code ?? '').trim();
  return code ? ` by ${name} (${code})` : ` by ${name}`;
}

function ago(iso) {
  if (!iso) return 'never';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  return `${Math.round(hrs / 24)} d ago`;
}

/**
 * Lets the user supply the TM export themselves.
 *
 * The workbook is parsed in this browser and cached in IndexedDB — the file is
 * never uploaded anywhere, which is what makes a static deployment safe.
 */
export default function UploadPanel({
  serverStates, onLoaded, onClose, onPublished, landing = false, contracts = STATES,
  shared = {}, assetRows = {}, onAssetsPublished,
}) {
  const [stored, setStored] = useState({});
  const [busy, setBusy] = useState(null); // { stateId, phase, pct, detail }
  const [error, setError] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef(null);
  const pendingState = useRef(null);
  // Care 360 / Private Service asset master, uploaded from the same row (the user, 26 Nov).
  const assetRef = useRef(null);
  const assetFor = useRef(null);
  const [assetBusy, setAssetBusy] = useState(null);
  const [assetError, setAssetError] = useState(null);
  const pickAssets = (stateId) => {
    assetFor.current = stateId;
    assetRef.current.value = '';
    assetRef.current.click();
  };
  const handleAssets = async (file) => {
    const stateId = assetFor.current;
    setAssetError(null);
    setAssetBusy(stateId);
    try {
      const pairs = await readAssetFile(file);
      await publishAssets(stateId, pairs, file.name);
      onAssetsPublished?.();
    } catch (e) {
      setAssetError({ id: stateId, message: e.message });
    } finally {
      setAssetBusy(null);
    }
  };

  // KL PM report for KPI automation (the user, 15 Dec), uploaded daily by the KL team like TM-KL.
  const pmRef = useRef(null);
  const [pm, setPm] = useState(null);
  const [pmBusy, setPmBusy] = useState(null);
  const [pmError, setPmError] = useState(null);
  // Test logins only for now (the user, 15 Dec).
  const [pmTest, setPmTest] = useState(false);
  useEffect(() => {
    if (!isConfigured()) return;
    supabase.auth.getUser().then(({ data }) => data.user && supabase.from('profile').select('code').eq('id', data.user.id).maybeSingle())
      .then((r) => setPmTest(['E6666', 'E7777', 'E8888', 'E9999'].includes(String(r?.data?.code ?? '').toUpperCase())), () => {});
  }, []);
  const pmReload = useCallback(() => { if (isConfigured()) klPmStatus().then(setPm); }, []);
  useEffect(() => { pmReload(); }, [pmReload]);
  const handlePm = async (file) => {
    setPmError(null);
    setPmBusy('Reading the PM report…');
    try {
      await uploadKlPm(file, (n, of) => setPmBusy(`Saving ${n.toLocaleString()} of ${of.toLocaleString()}…`));
      pmReload();
    } catch (e) {
      setPmError(e.message);
    } finally {
      setPmBusy(null);
    }
  };

  const reload = useCallback(() => { listUploads().then(setStored); }, []);
  useEffect(() => { reload(); }, [reload]);

  /*
   * Uttar Pradesh's tickets as they are now, to keep the other software's (shared/upMerge.mjs): the team's shared
   * copy, else this device's own. A shared copy that cannot be read stops the upload, because sharing without it
   * would drop the other software's tickets for everybody.
   */
  const currentUp = useCallback(async () => {
    const pub = shared.up;
    if (isConfigured() && pub) {
      const s = await fetchSharedDataset('up', pub).catch(() => null);
      if (!s) throw new Error('The UP tickets already shared could not be read, so this file was not loaded (the other software\'s tickets would have been dropped). Try again.');
      return { ...s, filename: pub.filename };
    }
    const u = await getUpload('up');
    return u ? { meta: u.meta, buffer: u.buffer, filename: u.filename } : null;
  }, [shared]);

  const handleFile = useCallback(async (file, forcedStateId) => {
    setError(null);
    const state = forcedStateId
      ? STATES.find((s) => s.id === forcedStateId)
      : detectState(file.name);

    if (!state) {
      setError(
        `Could not tell which contract "${file.name}" is for. `
        + 'Use the Upload button on the contract you want.',
      );
      return;
    }
    // Uttar Pradesh's export comes as .xls — a web page under an Excel name,
    // which the reader takes (shared/htmlTable.mjs). Anything else is refused here.
    if (!/\.xlsx?$/i.test(file.name)) {
      setError('That is not an Excel file. Export the TM report as Excel (.xlsx, or .xls for UP) and try again.');
      return;
    }

    setBusy({ stateId: state.id, phase: 'Starting', pct: 0 });
    try {
      let { buffer, meta } = await parseInWorker(file, state.id, (p) => {
        setBusy({ stateId: state.id, ...p });
      });
      let filename = file.name;
      // Uttar Pradesh: the old and the new software's exports side by side; this file replaces only its own
      // software's tickets (the user, 10 Dec 2026: "both they can upload both").
      if (state.id === 'up') {
        setBusy({ stateId: state.id, phase: 'Reading the shared tickets', pct: 99 });
        ({ buffer, meta, filename } = mergeUp({ buffer, meta, filename }, await currentUp()));
      }
      // Copy before storing: the same buffer is handed to the dashboard, and
      // IndexedDB would otherwise keep a reference to memory we hand away.
      await putUpload(state.id, { buffer: buffer.slice(0), meta, filename });
      reload();
      onLoaded(state.id, meta, buffer);

      /*
       * Publish after handing the dashboard its data, not before. Uploading 27 MB
       * takes a while and there is no reason to make this person watch it — their
       * figures are already on screen. A failure here is reported but does not
       * undo the local load, because a dataset only they can see still beats none.
       *
       * It used to be silent when `isConfigured()` was false — the whole block
       * was skipped and the uploader was left believing the team had the file.
       * That is how a Kerala export sat in one browser for a day while everyone
       * else saw an empty dashboard, so a skip now says so as loudly as a failure.
       */
      if (isConfigured()) {
        setBusy({ stateId: state.id, phase: 'Sharing with the team', pct: 100 });
        try {
          await publishDataset(state.id, { meta, buffer, filename });
          onPublished?.();
        } catch (e) {
          setError(`Loaded here, but not shared with the team: ${e.message}`
            + ' Use Share below to try again — the workbook does not need re-reading.');
        }
      } else {
        setError(
          'Loaded on this device only — this build has no Supabase connection, so it '
          + 'could not be shared with the team.',
        );
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  }, [onLoaded, reload, currentUp]);

  /**
   * Publishes a workbook that was already parsed in this browser.
   *
   * The artifact is in IndexedDB, so this costs an upload and nothing else — no
   * re-reading 46 MB of XML. Without it the only way to recover a failed or
   * skipped share was to find the workbook and do the whole thing again, which
   * is why a contract can end up loaded for one person and missing for everyone.
   */
  const share = useCallback(async (stateId) => {
    setError(null);
    setBusy({ stateId, phase: 'Sharing with the team', pct: 100 });
    try {
      const stored = await getUpload(stateId);
      if (!stored) throw new Error('That upload is no longer on this device.');
      await publishDataset(stateId, {
        meta: stored.meta, buffer: stored.buffer, filename: stored.filename,
      });
      onPublished?.();
    } catch (e) {
      setError(`Could not share it: ${e.message}`);
    } finally {
      setBusy(null);
    }
  }, [onPublished]);

  const pick = (stateId) => {
    pendingState.current = stateId;
    inputRef.current.value = '';
    inputRef.current.click();
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file, null);
  };

  return (
    <div className={landing ? 'upload-landing' : 'upload-sheet'}>
      <input
        ref={assetRef}
        type="file"
        accept=".xlsx"
        hidden
        onChange={(e) => { const file = e.target.files?.[0]; if (file) handleAssets(file); }}
      />
      <input
        ref={pmRef}
        type="file"
        accept=".xlsx"
        hidden
        onChange={(e) => { const file = e.target.files?.[0]; if (file) handlePm(file); }}
      />
      <input
        ref={inputRef}
        type="file"
        accept=".xlsx,.xls"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleFile(file, pendingState.current);
        }}
      />

      <div className="panel" style={{ '--i': 0 }}>
        <div className="panel-head">
          <div>
            <h2>{landing ? 'Load a BEMMP ticket export' : 'Data sources'}</h2>
          </div>
          {!landing && (
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none"
                   stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          )}
        </div>

        <div
          className={`dropzone${dragOver ? ' is-over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
        >
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor"
               strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 16V4M7 9l5-5 5 5" />
            <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
          </svg>
          {/*
            Named from `contracts`, which is already scoped to what the signed-in
            account may see. These were hard-coded as "TM-KL.xlsx or TM-AP.xlsx",
            so a Kerala coordinator was told to drop an Andhra file they cannot
            open, have no copy of, and would be refused by RLS if they did — an
            instruction that can only be followed wrongly.
          */}
          <p>
            Drop {contracts.map((c, i) => (
              <span key={c.id}>
                {i > 0 && (i === contracts.length - 1 ? ' or ' : ', ')}
                <strong>{c.file}</strong>
              </span>
            ))} here{contracts.length > 1 ? ', or use a contract below' : ''}.
            {' '}The contract is taken from the filename.
          </p>
        </div>

        {error && <p className="upload-error">{error}</p>}

        <div className="upload-list">
          {contracts.map((s) => {
            const up = stored[s.id];
            const pub = shared[s.id];
            const server = serverStates?.find((x) => x.id === s.id);
            const running = busy?.stateId === s.id;

            /*
             * Whether the team has this, and whether they have *this* copy.
             * Three states worth telling apart: nothing published, published but
             * older than what is on this device, and up to date. The middle one
             * is the case that was invisible before — a local upload that never
             * made it up looks identical to a shared one from the dashboard.
             */
            const behind = up && pub && new Date(up.uploadedAt) > new Date(pub.uploaded_at);
            const canShare = isConfigured() && Boolean(supabase) && up && (!pub || behind);

            return (
              <div className="upload-row" key={s.id}>
                <span className="state-code">{s.short}</span>
                <div className="upload-meta">
                  <div className="upload-name">{s.name}</div>
                  {running ? (
                    <div className="upload-progress">
                      <div className="upload-bar">
                        <div className="upload-bar-fill" style={{ width: `${busy.pct}%` }} />
                      </div>
                      <span>{busy.phase}{busy.detail ? ` · ${busy.detail}` : ''}</span>
                    </div>
                  ) : (
                    <>
                      {isConfigured() && pub && !canShare ? (
                        /* Shared and current: one line — tickets, file, who, when (the user, 3 Dec: "same row … time repeating"). */
                        <div className="upload-sub">
                          <span className="shared-dot" aria-hidden="true" />
                          {`${pub.rows.toLocaleString()} tickets · ${pub.filename ?? 'shared export'} · `}<span className="shared-who">{`${sharedBy(pub).replace(/^ by /, '').replace(/^ with the team$/, 'Shared')} · ${ago(pub.uploaded_at)}`}</span>
                        </div>
                      ) : (
                      <div className="upload-sub">
                        {/* The newest copy: the team's when it is newer than this browser's (the user, 3 Dec). */}
                        {up && !(pub && new Date(pub.uploaded_at) > new Date(up.uploadedAt))
                          ? `${up.rows.toLocaleString()} tickets · ${up.filename} · ${ago(up.uploadedAt)}`
                          : (pub
                            ? `${pub.rows.toLocaleString()} tickets · ${pub.filename ?? 'shared export'} · ${ago(pub.uploaded_at)}`
                            : (server
                              ? `${server.rows.toLocaleString()} tickets · built on the server`
                              : `Expects ${s.file}`))}
                      </div>
                      )}
                      {isConfigured() && (up || pub) && canShare && (
                        <div className={`share-state${canShare ? ' is-local' : ''}`}>
                          {canShare
                            ? (pub
                              ? 'The team has an older copy — share this one'
                              : 'On this device only — the team cannot see it')
                            : `Shared${sharedBy(pub)} · ${ago(pub?.uploaded_at)}`}
                        </div>
                      )}
                      {s.group === 'care360' && (
                        <div className="upload-sub asset-sub">
                          {assetBusy === s.id
                            ? 'Reading the asset master…'
                            : assetRows[s.id]
                              ? (<>{`Assets ${assetRows[s.id].rows.toLocaleString()} · ${Object.entries(assetRows[s.id].categories ?? {})
                                .filter(([k]) => k === 'AMC' || k === 'CAMC').map(([k, v]) => `${k} ${v.toLocaleString()}`).join(' · ')} · `}
                                <span className="shared-who">{`${assetRows[s.id].uploaded_by_name ? `${assetRows[s.id].uploaded_by_name}${assetRows[s.id].uploaded_by_code ? ` (${assetRows[s.id].uploaded_by_code})` : ''} · ` : ''}${ago(assetRows[s.id].uploaded_at)}`}</span></>)
                              : 'No asset master'}
                        </div>
                      )}
                      {assetError?.id === s.id && <div className="asset-error" role="alert">{assetError.message}</div>}
                      {s.id === 'kl' && pmTest && (
                        <div className="upload-sub asset-sub">
                          {pmBusy ?? (pm?.last?.pm
                            ? (<>{`PM report ${Number(pm.pm).toLocaleString()} · `}<span className="shared-who">{`${pm.last.pm.by} · ${ago(pm.last.pm.at)}`}</span></>)
                            : 'No PM report')}
                        </div>
                      )}
                      {s.id === 'kl' && pmError && <div className="asset-error" role="alert">{pmError}</div>}
                    </>
                  )}
                </div>
                <div className="upload-actions">
                  {canShare && !running && (
                    <button
                      type="button"
                      className="upload-btn"
                      disabled={!!busy}
                      onClick={() => share(s.id)}
                    >
                      Share
                    </button>
                  )}
                  {up && !running && (
                    <button
                      type="button"
                      className="upload-clear"
                      onClick={async () => { await deleteUpload(s.id); reload(); }}
                    >
                      Remove
                    </button>
                  )}
                  <button
                    type="button"
                    className="upload-btn"
                    disabled={!!busy}
                    onClick={() => pick(s.id)}
                  >
                    {s.group === 'care360' ? (up || pub ? 'Replace TM' : 'Upload TM') : (up ? 'Replace' : 'Upload')}
                  </button>
                  {s.id === 'kl' && pmTest && (
                    <button
                      type="button"
                      className="upload-btn"
                      disabled={!!busy || !!pmBusy}
                      onClick={() => { pmRef.current.value = ''; pmRef.current.click(); }}
                    >
                      Upload PM
                    </button>
                  )}
                  {s.group === 'care360' && isConfigured() && (
                    <button
                      type="button"
                      className="upload-btn"
                      disabled={!!busy || !!assetBusy}
                      onClick={() => pickAssets(s.id)}
                    >
                      {assetRows[s.id] ? 'Replace assets' : 'Upload assets'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

      </div>
    </div>
  );
}
