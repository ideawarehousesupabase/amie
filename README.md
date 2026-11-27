# AMIE MVP: Analytical Measurement Impact Engine

AMIE is a retrospective impact assessment tool for GMP quality-control laboratories. When a reference standard's potency is re-assigned, AMIE does four things:

- traces the historical tests that are genuinely exposed to it;
- decides whether a defensible quantitative reconstruction is possible (the **Data Sufficiency Gate**);
- recalculates the results with the method version that was in force on each test date, and propagates their uncertainty;
- compares the corrected intervals with the specification, ranks them, and recommends a minimum retest set.

When the evidence is insufficient, AMIE switches to **Risk / Investigation Mode**: it reports what is missing and generates no corrected numbers.

The MVP uses only user-supplied data (CSV upload or manual entry) and a deterministic rule-based engine. It uses no AI or machine learning. Every input, result, review decision and audit entry is stored in Firebase.

## Quick start

```bash
npm install
npm run dev          # http://localhost:5173, uses Firebase (.env)
```

| Command | Purpose |
|---|---|
| `npm run dev` | Development server connected to Firebase |
| `npm run build` | Type-check and production build (`dist/`) |
| `npm test` | All unit, service-integration and UI tests (in-memory store; never touches Firebase) |
| `npm run test:coverage` | Same, with a coverage report |
| `npm run test:live` | Opt-in smoke test against the Firebase project in `.env`: writes probe documents (including a CSV and a PDF in the file store) to the app's Firestore collections, then deletes them |
| `npm run dev:local` | **Local test mode**: same app, data kept in the browser only (never sent to Firebase). For demos and UI testing; not included in production builds. |

The test cases are mapped to the brief's requirements in [tests/TEST_CASES.md](tests/TEST_CASES.md).

## Firebase configuration

- All Firebase settings are read from `.env` (`VITE_FIREBASE_*`) by one file, `src/lib/firebase.ts`. `.env` is git-ignored, and `.env.example` lists the variable names.
- **Firestore** stores everything: users, assessments, imported records, methods, results, review history and audit logs.
- **Firestore only, on the free Spark plan.** Firebase Storage is not used. Uploaded CSV files and generated PDF reports are kept in Firestore (`storedFiles` plus `storedFileChunks`). Each file is split into chunks of under 1 MiB, written before its file record, and its SHA-256 checksum is verified every time it is downloaded.
- Firebase Authentication is **not** used, as specified. Accounts are Firestore documents. Passwords are hashed in the browser with PBKDF2-SHA256 (600,000 iterations, random salt) and are never stored in plain text.
- `firestore.rules` enforces data integrity: no deletes, append-only audit and review history, write-once files, immutable results and method versions. Deploy it with `firebase deploy --only firestore:rules --project <projectId>`. Deploying replaces the project's existing rules, so merge them if the project is shared with other apps.
- Free-plan limits: Firestore allows 1 GiB of stored data, 50,000 document reads and 20,000 writes per day. Importing a CSV writes one document per row, plus about one document per 300 KB of file. If the daily quota is reached, the app says so; records and report references already saved are kept, and a PDF whose copy could not be saved can still be downloaded from the page. `VITE_FIREBASE_STORAGE_BUCKET` stays in `.env` as part of the standard Firebase configuration but is not used.

## Roles

| Role | Can do |
|---|---|
| **Analyst** | Create and manage own assessments; import or enter data; fix or quarantine records; register method versions; run assessments; generate PDF reports; submit for review |
| **Reviewer / Approver** | Review submitted assessments; comment or request corrections; return for rework; approve with an electronic signature (password re-entry); approve or reject method versions |

An analyst can never approve their own work. A reviewer cannot approve an assessment they prepared or a method version they registered. Assessments are locked while they await review and after sign-off.

## Workflow and statuses

`Draft` → (run) `Processing` → (submit) `Awaiting Review` → `Returned for Rework` or `Signed Off`.

Submitting requires two things:

- the latest run must match the current inputs (input hash);
- an evidence report must have been generated for that run.

## CSV formats (MVP v1)

Headers are case-insensitive. Dates must be ISO 8601 (`YYYY-MM-DD`, optionally with a time). Numbers use a decimal point. Calculation inputs go in extra columns named `name [unit]`, e.g. `W_std [mg]`; the name must match the method equation's variable. Templates can be downloaded from the **Laboratory data** tab.

- **CDS test results:** `test_id, sample_id, test_date, method_id, standard_lot, reported_result, result_unit`, plus input columns.
- **LIMS samples:** `sample_id, batch_id, product, spec_version, spec_low, spec_high, spec_unit`, optional `batch_status`, plus optional input columns.

The importer checks every row for missing columns, types, dates, units syntax and duplicates. Invalid rows are **quarantined with their reasons**, never dropped. Values that were imported valid stay locked; only missing information can be added. Every correction is audited.

## Rule-based engine (`src/engine`)

| Step | Rule |
|---|---|
| Tracing | A test is exposed when it used the affected lot within the standard's validity period (and the optional affected period). A test is flagged when its sample–batch link or method version cannot be confirmed. Excluded tests carry a stated reason. |
| Data Sufficiency Gate | All of these must pass: supported issue type, exposed records, approved correction value, an approved method version in force for every record, all equation inputs, correct units, specification limits and uncertainty information. Otherwise the case routes to Risk / Investigation Mode. |
| Method selection | The non-rejected version with the latest effective-from date on or before the test date. If that version is still pending approval, the record is blocked; an older version is never substituted. |
| Reconstruction | The equation is first recalculated with the original potency and must reproduce the reported result (provenance check). The corrected value is then calculated with the approved potency. The original result is never modified. |
| Uncertainty | GUM first-order propagation with exact sensitivity coefficients (automatic differentiation of the equation). Potency and method constants are treated as shared, fully correlated components; pairwise correlation between results is reported. |
| Specification | The corrected interval is classified as within, crossing a limit, or outside, in neutral language. AMIE makes no batch decision. |
| Prioritisation | Ordered by evidence status, then by distance to the nearest limit in units of the expanded uncertainty, each with stated reasons. |
| Retest set | R1: every interval that crosses a limit. R2: one confirmation, the result closest to the limit among those whose conclusion changed. Collapsed to one retest per sample. |

Each run stores its inputs' SHA-256 hash and the ruleset version (`AMIE-RS-1.0.0`), so results can be reproduced from the saved data.

## What the client must supply

The MVP contains **no built-in scientific equations or parameters**. Before quantitative use, the client needs to provide and approve:

1. The approved assay equation(s), with variables, units, rounding rule and effective dates, entered in **Calculation methods**.
2. The uncertainty model for each input or constant, and the coverage factor.
3. Correction certificates for each case: the corrected potency, its expanded uncertainty with its coverage factor, and the approval reference.
4. Real CDS/LIMS export samples, to confirm or adapt the MVP v1 CSV formats.
5. Sign-off of the retest selection rules (R1 and R2 above).

## Known limitations

- Without Firebase Authentication, Firestore security rules cannot tell users apart. Role checks are enforced by the app, and anyone holding the web configuration could read the database, including password hashes, or bypass the app. Firebase Authentication or a backend would be needed for production.
- Users choose their own role at registration. Separating duties then relies on organisational control of accounts.
- Quantitative reconstruction covers reference-standard potency correction only. Other issue types use Risk / Investigation Mode.
- Calculations run in the browser. Typical assessments are fast, but very large imports (thousands of rows) take longer.

## Project structure

```
src/engine      deterministic engine (pure TypeScript, unit tested)
src/services    Firebase-backed services: auth, assessments, records, methods, runs, review, reports, audit
src/data        persistence layer (Firebase, plus in-memory store for tests/local mode)
src/pages       screens; src/pages/assessment holds the assessment workspace tabs
src/components  shared UI components
tests           engine unit tests and end-to-end workflow test
```
