# BEMMP Service Dashboard

Analytics over BEMMP (Biomedical Equipment Maintenance & Management Program) service
tickets for Cyrix Healthcare. Kerala and Andhra Pradesh contracts, with open-call,
penalty, FTFR and repeat-call analysis and drill-down at every level.

A static React app with no backend for ticket data, which comes from one of two places:

- **Server build** — a Node script reads the `TM-*.xlsx` exports once and emits a compact
  columnar artifact the browser loads into typed arrays.
- **Upload build** — the user picks their own `TM-*.xlsx` and it is parsed *in the
  browser*, so no ticket data is ever published or transmitted.

Both paths share the same row pipeline (`shared/schema.mjs`) and produce byte-identical
output.

Signed-in users also get the daily penalty meeting's **ticket tracker** (with
Kerala, Andhra and Uttar Pradesh trackers), account administration, and
**Cyra**, a plain-language assistant that answers questions about the figures
without the model ever seeing ticket data.

Since late October it also carries working tools beyond the analytics, each
behind its own scope: the **quotation tracker** (requests, Team Lead and
Purchase steps, Word templates read with AI help, mails and phone
notifications), the **Medtronic** call tracker, the **PM checklist**, and
**Care 360 / Private BEMMP** figures read from FieldPro ticket exports, with an
AMC/CAMC asset master.

> Part of **Cyrix One**, the platform at [app.cyrix.in](https://app.cyrix.in).
> System-wide picture: [Cyrix One Platform — System Architecture](https://claude.ai/artifact/HNYWoBqCJ6Xh3XcREuKpTu)
> (ask Adrian for access). Every repository: [REPOSITORIES.md](https://github.com/CYRIX-Healthcare-Pvt-Ltd/cyrix-platform/blob/main/docs/REPOSITORIES.md).

## At a glance

| | |
|---|---|
| Served at | `app.cyrix.in/bemmp` (portal rewrite to `cyrix-bemmp-dashboard.vercel.app`); also on-prem Docker on port 4173 and an upload-only build on GitHub Pages |
| Stack | React 18, Vite, plain JS and hand-written CSS; Node scripts (`node:test`, `pg`); Vercel functions in `api/`; optional Cloudflare Worker in `serverless/` |
| Database | Shared Supabase project (the same one as KPI): sign-in, accounts, meeting notes, audit, shared datasets in Storage. **Ticket figures never go into Postgres**: they are a columnar file built from the TM exports |
| Sign-in | The portal's session on app.cyrix.in; optional shared-password gate (`BEMMP_PASSWORD`) on the self-hosted server |
| Hosting | Vercel project `cyrix-bemmp-dashboard`; Docker (`docker-compose.yml`); GitHub Pages (`.github/workflows/deploy.yml`, upload build) |
| Maintainers | Kevin |
| Status | Live |

## Run locally

```bash
npm install
npm run build:data     # reads BEMMP DATA/*.xlsx -> public/data/
npm run dev            # http://localhost:5173/bemmp/
```

`build:data` needs the workbooks in `BEMMP DATA/` (git-ignored). Without them,
run `npm run dev` and load a workbook through the **Data** panel instead.

### Commands

| Command | What it does |
|---|---|
| `npm run build:data` | Rebuild every state's artifact. `npm run build:data kl` for one. |
| `npm run refresh` | `build:data` + `build` |
| `npm run dev` | Vite dev server |
| `npm run build` | Server build → `dist/` (37 MB, data included) |
| `npm run build:static` | Upload build → `dist/` (235 KB, no data) |
| `npm run serve` | Serve `dist/` on localhost and the LAN, with the Refresh API |
| `npm start` | `build` + `serve` |

## Environment variables

`.env.local` for local runs, `.env` for Docker (both git-ignored), Vercel for
the hosted build. See `.env.example` and `.env.local.example`.

| Name | Where it is set | Secret? | What it is for |
|---|---|---|---|
| `VITE_SUPABASE_URL` | `.env.local`, Vercel | no | The shared Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | `.env.local`, Vercel | no (publishable key) | Browser access; row-level security does the protecting |
| `VITE_BASE` | build environment | no | Base path; defaults to `/bemmp/`, the Pages workflow overrides it |
| `VITE_ASSISTANT_URL`, `VITE_ADMIN_URL` | build environment | no | Where the assistant and accounts API live, for static builds |
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | Vercel, `.env` | **yes** (service key) | `api/` functions and scripts; bypasses row-level security, never `VITE_` |
| `SUPABASE_PROJECT_REF`, `SUPABASE_DB_HOST`, `SUPABASE_DB_PASSWORD` | `.env.local` only | **yes** (password) | `scripts/db.mjs`, which runs a `.sql` file against the database |
| `OPENAI_API_KEY` | `.env` / `.env.local` (self-hosted); `app_secret` table (Vercel) | **yes** | Cyra and voice. On Vercel it is read from `app_secret`, set with `scripts/set-secret.mjs` |
| `OPENAI_MODEL`, `OPENAI_TTS_MODEL` | same | no | Optional model overrides |
| `GITHUB_MODELS_TOKEN`, `GEMINI_API_KEY` | Vercel | **yes** | `api/quote-boxes.js`: reading a quotation Word template (GPT-4.1 through GitHub Models first, then Gemini, then rules alone) |
| `BEMMP_PASSWORD`, `BEMMP_USER` | `.env` (self-hosted) | **yes** (password) | Optional shared-password gate over the whole server, including `/api/*` |

## Database

Sign-in, accounts and the meeting live in the shared Supabase project. The
ticket figures do not: they are `public/data/<state>/tickets.bin` and
`meta.json`, built by `npm run build:data` or in the browser from an upload,
and shared through Supabase Storage.

- `supabase/migrations/0001`–`0009` were written for BEMMP's own project,
  now retired, and replayed onto the shared project by
  [Cyrix-KPI 0060–0062](https://github.com/CYRIX-Healthcare-Pvt-Ltd/Cyrix-KPI/tree/main/supabase/migrations)
  (`is_admin` renamed `bemmp_is_admin` there).
- `0010` onward came after the move and are applied to the shared project
  from here, by hand (`0123` as of 17 Dec 2026):

  | Migrations | What they cover |
  |---|---|
  | 0010–0011 | Uttar Pradesh tracker, Cyra per person |
  | 0012–0013, 0051, 0072, 0077–0079, 0081–0082, 0084, 0097–0098 | The Medtronic call tracker (a manager assigns to direct reportees; an Excel of SAP no + some columns changes only those) |
  | 0014 | PM checklist |
  | 0015–0071, 0073–0076, 0083, 0085–0089, 0092–0093, 0096, 0105, 0116 | The quotation tracker: steps, roles, photos, mails, templates, transfers (the reporting manager too), stock requests |
  | 0119, 0123 | CAMC stops at the coordinator's check (Send to PR, From stock - ITR, or Create quotation then the customer's approval); PR says Clarify when there is no quotation; 0123 sends QR-362 back to that check |
  | 0080 | Tracker history skips sync |
  | 0090–0091 | Care 360 sharing and the AMC/CAMC asset master |
  | 0094–0095, 0099–0100 | Care 360 ticket tracker: ticket status (incl. Software), status upload, Pending Call - Master columns, the Revive Lab ticket against a call |
  | 0101 | The state check runs once a query, not once a row (KL tracker timeouts) |
  | 0102, 0106 | Trackers: the Revive Lab request found by its ticket; PI/PR/PO from Procurement fill blanks |
  | 0103–0104, 0107, 0110, 0117–0118 | Calibration sub-module (from the Workload Tracker Apps Script): visit and coordinator forms, SW Admin people, a per-person module; `?open=<module>` opens it from a link; report photos saved under either sign-in id; reporting follows the employee data (no Reports to box); an Observer or Manager ticked Can enter visits gets the visit form |
  | 0108–0109, 0111, 0121–0122 | Medtronic Daily tracker: the Google call log as Medtronic's second sub-module; every engineer of the team listed (a red 0 with no entries); team list fast; a TM upload fills only blanks and keeps what was entered |
  | 0112–0115 | One time service (OTS): raised by a Sales engineer or Sales coordinator, worked by Service coordinator, Team Lead and engineer, billed by the Sales coordinator; spares raise `QR-<OTS no>` in the quotation tracker. Open only to the test login Henry - Test (E9999) for now, who plays every role |
  | 0120 | OTS corrections: 10-digit phone, up to 2 photos, order copy, Service coordinator Send back and Send again, the spare from PR onwards with the Sales coordinator |

  Uttar Pradesh now takes the new software's TM export as well as the old one:
  each upload replaces only its own software's tickets (`shared/upMerge.mjs`).
  Errors from localhost and the office network are not reported to Ops.
  Quotations take a GST % per item, with one GST line per rate. A reload stays
  on the tab you were on, and Back to a list returns to the row you opened
  (`src/data/keepListPlace.js`, the same rule in every app since 17 Dec 2026).

  The Kerala upload also sends KPI the TM tickets with Indent (AF) and CYR IDs,
  and the Kerala row has Upload PM, for KPI's automatic KPIs (KPI 0348–0352;
  the automatic figures themselves are test logins only as of 16 Dec 2026).

  Quotation mail goes through KPI's `qt-mail` edge function. Run a migration
  with
  `node scripts/db.mjs supabase/migrations/<file>.sql`. Check which project
  `.env.local` points at before you run one.

## Deploy

See [DEPLOY.md](DEPLOY.md). Short version:

- **Office users** → `npm start` on one machine. One-click Refresh, nothing leaves the
  building.
- **A link you can send out** → `npm run build:static` to GitHub Pages. Ships no data;
  users upload their own export.

Do not publish the server build to a public host — the artifact contains engineer names
and phone numbers.

- **app.cyrix.in/bemmp** → Vercel builds `main` on every push. `vercel.json`
  rewrites `/bemmp/api/*` to the `api/` functions and serves the SPA under
  `/bemmp/`.

Full instructions, including Docker on the office server, the tunnel, the
password gate and refreshing the data: [DEPLOY.md](DEPLOY.md).

## Checks before merging

```bash
npm test           # node:test, ~250 ms, synthetic fixtures, no workbooks needed
npm run build      # Vite build
npm run build:data # if the pipeline changed: must reproduce every figure in BASELINE.md
```

`BASELINE.md` (git-ignored) holds the real per-state totals; ask Kevin for it.

## How it works

[CLAUDE.md](CLAUDE.md) documents the business rules that are easy to get
wrong: the three ticket buckets (open, parked shown as "Unresolved calls",
resolved), penalty calls and penalty money, FTFR's Sunday rule and settled
cutoff, the normalisations applied at build time, the assistant's data
boundary, accounts and audit. Read it before changing anything in
`shared/schema.mjs` or `src/data/`.

**The shared Cyra frame** (since 5 Dec 2026): the Cyra mark top left, the side menu (expanded, collapsed or open on hover, remembered in `cyrix.nav`), the theme shared through `cyrix.theme` and the Ctrl+K app switcher, the same in every Cyrix app. Here it is `CyraMark.jsx`, `KitAccount.jsx` and `kit-frame.css`; `SideNav` publishes its tabs to the switcher. Change it in every app together; see the [nav kit](https://github.com/CYRIX-Healthcare-Pvt-Ltd/cyrix-platform/blob/main/docs/NAV-KIT.md).

## Related docs

- [CLAUDE.md](CLAUDE.md): business rules, architecture, and why each one is as it is
- [DEPLOY.md](DEPLOY.md): every way to publish it, and the data-sensitivity warning
- [cyrix-platform README](https://github.com/CYRIX-Healthcare-Pvt-Ltd/cyrix-platform#readme): the portal and how a module is added
