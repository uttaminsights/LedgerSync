# LedgerSync

**Reconcile your bank statements with your books — automatically.**

Import a bank statement and your ledger export (Tally, QuickBooks, Zoho, a spreadsheet…), and LedgerSync pairs up
matching transactions, flags the ones that need a human eye, and shows you exactly what's left to reconcile on a
live dashboard.

![CI](https://github.com/uttaminsights/LedgerSync/actions/workflows/ci.yml/badge.svg)
![Node 22.13+](https://img.shields.io/badge/node-22.13%2B-339933?logo=nodedotjs&logoColor=white)
![React 19](https://img.shields.io/badge/react-19-61dafb?logo=react&logoColor=black)
![SQLite](https://img.shields.io/badge/sqlite-built--in-003b57?logo=sqlite&logoColor=white)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

![Dashboard](docs/screenshots/dashboard.png)

| Review queue | Transactions |
| --- | --- |
| ![Reconcile](docs/screenshots/reconcile.png) | ![Transactions](docs/screenshots/transactions.png) |
| **Smart CSV import** | **Accounts** |
| ![Import](docs/screenshots/import.png) | ![Accounts](docs/screenshots/accounts.png) |
| **Per-account matching rules** | **Settings** |
| ![Account matching rules](docs/screenshots/account-rules.png) | ![Settings](docs/screenshots/settings.png) |

<details><summary>Light theme, phone, printed report and keyboard shortcuts</summary>

![Dashboard, light theme](docs/screenshots/dashboard-light.png)

| Phone | Printed report (A4) |
| --- | --- |
| <img src="docs/screenshots/mobile.png" width="300" alt="Dashboard on a phone"> | <img src="docs/screenshots/print-report.png" width="420" alt="First page of the printed report"> |

![Keyboard shortcuts](docs/screenshots/shortcuts.png)
</details>

## Tech stack

| Layer | Choice | Why |
| --- | --- | --- |
| UI | React 19, Vite, Recharts, lucide icons | Fast dev loop, code-split pages, accessible charts |
| API | Node + Express 5 | Small REST surface (`server/api.js`) |
| Storage | Built-in `node:sqlite` (WAL) | Zero native modules; money stored as integer paise |
| Matching | Hand-written scorer + one-to-one assignment (`server/matcher.js`) | Explainable: every suggestion lists its reasons |
| Quality | `node:test` unit + API tests, end-to-end script, GitHub Actions CI | Every PR runs tests and a production build |

## Quick start

```bash
npm install
npm run dev        # API on :4000 + UI on http://localhost:5173
```

The first run seeds ~4 months of realistic demo data across three accounts (HDFC current account, ICICI
operations account, Razorpay settlements) so there's something to explore straight away.
Settings → *Start from scratch* wipes it so you can use your own files.

| Command | What it does |
| --- | --- |
| `npm run dev` | API (auto-restart) + Vite dev server with hot reload |
| `npm run build && npm start` | Production build, served by the API on http://localhost:4000 |
| `npm test` | Unit tests for the CSV parser, date parser and matching engine |
| `npm run seed` | Reset the database to fresh demo data |
| `node scripts/e2e.mjs` | End-to-end API check against a running server (imports the sample files, verifies matches) |

Requires Node 22.13+ (uses the built-in `node:sqlite` — no native modules to compile).

## Features

- **Dashboard** — bank vs. book balance trend, reconciliation status, weekly cash flow, spend by category,
  oldest open exceptions and an activity feed. Filter everything by account, and pick the period the balance
  trend and spend cover (30 days, 90 days, 6 months or a year). Open exceptions are grouped by age (under 30,
  31–60, 61–90, over 90 days); click a group to see its items in Transactions.
  A **Today vs. yesterday** card compares money in and out, bank and book lines, rows imported and matches made
  across the last two days; click either day to open its transactions.
- **Smart CSV import** — skips bank preamble lines, auto-detects columns (date, narration, debit/credit or signed
  amount, reference, category, Dr/Cr), reads `DD/MM/YY`, `MM/DD/YYYY`, `2026-11-03`, `03-Nov-2026`, Indian digit
  grouping (`1,23,456.78`), `(500)` and `250 Dr`. Re-importing the same file never creates duplicates.
  Two sample files are built into the Import page.
- **Matching engine** — scores every candidate pair on amount, date distance, narration similarity (noise words
  like NEFT/UPI/IMPS stripped, invoice numbers compared exactly) and reference numbers, then picks the best
  one-to-one assignment.
  - High-confidence pairs are reconciled automatically.
  - Look-alike payments, timing gaps, **amount differences** (e.g. gateway fees) and **different invoice
    numbers** (INV1102 in the bank vs Invoice #1103 in the books) go to a review queue with
    the reasons spelled out.
  - A look-alike only counts as a rival while it's still free: two equal rent payments a day apart, each
    booked on its own day, are both matched automatically.
  - Rejected suggestions are remembered and never proposed again — the **Rejected** tab lists them with an
    *Undo* that sends the pair back to the review queue.
- **Reconcile workspace** — confirm/reject suggestions (or bulk-confirm, or fly through the queue with
  <kbd>J</kbd>/<kbd>K</kbd> to move, <kbd>C</kbd> to confirm, <kbd>X</kbd> to reject), match anything by hand side-by-side,
  one-click *Add to books* for bank fees or interest, unmatch reconciled pairs.
- **Transactions** — searchable, sortable, filterable table of everything, plus manual entries. The download
  button exports exactly the rows you're looking at (all pages, same filters and sort) as CSV.
- **Accounts & settings** — per-account balances and progress, date tolerance, amount tolerance (0–10%, default 3%) and auto-accept threshold, currency.
  Any account can override the three matching rules (e.g. a wider date window for a payment gateway whose payouts land
  late); blank means "use Settings", and the card shows an *Own rules* tag.
- **Export** — download a reconciliation report CSV (dashboard → download icon), or print the dashboard as a
  one-page-per-section report (dashboard → Print, or Ctrl+P). It always prints in the light theme, with the charts
  redrawn to fit an A4 page.
- **Keyboard shortcuts** — <kbd>G</kbd> then <kbd>D</kbd>/<kbd>R</kbd>/<kbd>T</kbd>/<kbd>I</kbd>/<kbd>A</kbd>/<kbd>S</kbd> jumps to
  Dashboard, Reconcile, Transactions, Import, Accounts or Settings; <kbd>?</kbd> (or the keyboard icon) lists every shortcut.
- Dark & light themes, responsive down to phone width.

## How matching works

```
score (exact amount)   = 0.55 + 0.20 × date closeness + 0.25 × description similarity (+0.20 if references match)
score (amount differs) = capped at 0.75, so it always needs review; pairs > 3% apart are never proposed
invoice no. mismatch   = −0.30 and capped at 0.60 when both sides name an invoice/bill/PO number and none agree
gateway fee            = +0.10 when a Razorpay/PayU/Cashfree/… payout is up to 3% below the book entry (still needs review)
```

`score ≥ auto-accept threshold` (default 80%) and no near-equal rival → **auto-matched**.
`45% ≤ score < threshold` → **needs review**. Everything else stays **unmatched**.

## Project layout

```
server/
  index.js      Express app; serves /api and (in production) the built UI
  api.js        REST routes
  matcher.js    Scoring + one-to-one assignment
  csv.js        CSV parsing, column detection, amount parsing
  dates.js      Date parsing and helpers
  summary.js    Dashboard aggregates
  seed.js       Demo data generator
  db.js         SQLite schema and settings (data/ledgersync.db)
client/src/
  App.jsx       Shell, navigation, global state
  pages/        Dashboard, Reconcile, Transactions, Import, Accounts, Settings
  components/   Shared UI (toasts, modals, pills, rings, count-up numbers)
```

Amounts are stored as integers in minor units (paise/cents), so totals never drift from floating-point rounding.

## License

[MIT](LICENSE)
