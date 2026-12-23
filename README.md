# TemplateShift AI

Lossless academic document adaptation for university and PhD students, research supervisors, and thesis formatting desks. TemplateShift AI preserves original `.docx` formatting, XML styles, margins, emblems, headers, footers, and locked institutional/person names while rewriting topic-specific sections against verified sources.

## Key Features

- **Lossless DOCX XML Patching**: Edits only `<w:t>` text runs inside `word/document.xml` (and optional headers/footers) while keeping `word/media/*`, `word/styles.xml`, themes, margins, and drawings byte-for-byte intact. Also supports PDF template import with rebuilt A4 DOCX export.
- **Preservation Lock Manifest & Leakage Audit**: Detects institutional names, degrees, guides, authors, certificates, and old-topic terms. Runs live word-boundary regex audits (`src/lib/audit.ts`) to flag any surviving old-topic words before export.
- **Evidence Sheet & Live Citation Verification**: Builds grounded Evidence Cards from uploaded papers (PDF/DOCX/TXT) or live search, verifies DOIs/PMIDs directly against Crossref and PubMed E-utilities, checks in-text citation consistency, renumbers citations across chapters (Vancouver/IEEE/APA), and exports BibTeX (`.bib`) and RIS (`.ris`).
- **Real-Time Similarity & External Report Tracking**: Highlights matched n-gram phrases inline (excluding quotes and bibliography), offers one-click academic paraphrasing on flagged units, and imports/tracks Turnitin or Copyleaks summary metrics.
- **University Manifest Library & Batch Queue**: Saves anonymized structural lock blueprints (personal names stripped automatically) for reuse across departments, and supports queuing up to 10 thesis sessions for sequential processing.
- **Supervisor Review Export & Pre-Export Checklist**: Generates a self-contained, zero-script HTML diff review report with sign-off block and optional Turnitin/Copyleaks summary, plus an optional AI Assistance Disclosure appendix and automatic DOCX metadata scrubbing.
- **Local-First Multi-Project Storage**: Saves drafts in `sessionStorage` and multiple projects in browser IndexedDB (`src/lib/projectLibrary.ts`) with JSON import/export and zero cloud database cost.

## Architecture

- **Frontend (`src/`)**: React 19, Vite, TypeScript, Tailwind CSS v4, JSZip, Mammoth, pdfjs-dist, and `docx` for rebuilt A4 exports.
- **Backend (`server.ts`)**: Express server serving the Vite app in dev / `dist/` in production, keeping Gemini API keys strictly server-side, rotating across optional fallback keys and models on quota errors, and proxying PubMed/Crossref lookups.
- **Security & Validation (`src/lib/serverGuards.ts`)**: Sliding-window per-IP rate limiting, strict request payload caps, JSON parse/size error handling, and safe response headers.

## Quick Start

### Prerequisites

- Node.js 22+
- npm 10+
- A Gemini API key from Google AI Studio (separate GCP projects are recommended if configuring fallback keys, since quotas apply per project)

### Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` (or `.env.local`) and set your server-side key:

   ```env
   GEMINI_API_KEY="your-primary-gemini-api-key"

   # Optional fallback keys (comma-separated or single fallback variable):
   # GEMINI_API_KEY_FALLBACK="your-secondary-project-key"
   # GEMINI_API_KEYS="key-project-1,key-project-2"
   ```

3. Start the development server:

   ```bash
   npm run dev
   ```

   Open `http://localhost:3000`.

### Production Build

```bash
npm run build
NODE_ENV=production npm start
```

The server listens on `PORT` (default `3000`).

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Starts Express + Vite dev middleware on port 3000 |
| `npm test` | Runs the Node test runner on `src/lib/core.test.ts` |
| `npm run lint` | Runs TypeScript type checking (`tsc --noEmit`) |
| `npm run build` | Builds the frontend bundle into `dist/` |
| `npm start` | Starts the production Node server (`node server.ts`) |
| `npm run clean` | Removes `dist/` and `server.js` (cross-platform) |

## Privacy & Academic Integrity Model

- **Server-side keys only**: API keys live exclusively in server environment variables (`process.env`) and are never exposed to the browser or committed to git.
- **Automatic DOCX metadata scrubbing**: Uploaded `.docx` templates have author metadata, company/manager properties, comments, revision markings, and RSID attributes stripped before indexing and export.
- **Zero fabricated primary data**: Sensitive sections (ethics certificates, consent forms, primary survey results) can be locked verbatim, and rewriting prompts prohibit fabricating DOIs, quotes, p-values, or participant counts.
- **Safe exports**: Supervisor diff review HTML escapes all dynamic content and omits `<script>` tags completely. Exported manifest blueprints strip personal author/guide/family names.

## Troubleshooting

- **Health check**: Visit `GET /api/health` to confirm `{ "ok": true, "configured": true, "keyCount": ..., "healthyModelCount": ... }`.
- **Rate limit (HTTP `429`)**: Wait for the `Retry-After` interval indicated in the response before retrying.
- **Payload too large (HTTP `413`)**: Keep individual JSON API requests under `10 MB`; trim excessively large reference excerpts or split large thesis chapters into smaller batches.
- **Missing or invalid key (HTTP `401`)**: Verify `GEMINI_API_KEY` is set in `.env` or your hosting platform's secrets panel and restart the server.

## License

Licensed under the Apache License, Version 2.0. See [LICENSE](./LICENSE) for details.
