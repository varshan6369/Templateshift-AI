# Security Policy

## Supported Versions

Only the latest release on the primary branch receives security updates and fixes.

## Reporting a Vulnerability

If you discover a security issue, please report it privately before disclosing it publicly:

- Email: `vinothdvino1984@gmail.com`
- Include: a clear description of the issue, reproduction steps, affected route or file, and potential impact.
- Avoid including real API keys, private student manuscripts, or personal data in your report.

We aim to acknowledge reports within 3 business days and coordinate a fix before public disclosure.

## Built-In Security Controls

### Credential Isolation
- All AI provider API keys and base URLs (`GEMINI_API_KEY*`, `GROQ_*`, `OPENROUTER_*`, `OPENAI_*`, `ANTHROPIC_*`, `LOCAL_AI_*`, `CUSTOM_AI_*`) are read exclusively on the server via `process.env` and are never embedded in client bundles, accepted from browser inputs, or returned in API responses (`GET /api/ai/providers` exposes only masked `protocol://host` hints).
- Never commit `.env` or `.env.local` files to source control. If a key is ever pasted into chat, logs, or a commit, revoke and rotate it immediately in the provider's console.
- Note that Gemini quotas are enforced per Google Cloud project, not per key; fallback keys only provide independent capacity when issued from separate projects.

### API Hardening & Rate Limiting
- Per-IP sliding-window rate limiting protects `/api/ai/*`, `/api/gemini/*`, and `/api/citations/*` routes and returns HTTP `429` JSON with a `Retry-After` header when exceeded.
- JSON request bodies are capped at `10 MB`, with clean `400` (malformed JSON), `413` (payload too large), and `500` (unexpected server error) JSON responses instead of stack traces.
- Route handlers enforce strict type, length, provider ID, and array-count limits before sending prompts or citation queries upstream.
- Standard protective HTTP headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and restrictive `Permissions-Policy`) are enabled on server responses. `X-Frame-Options: DENY` is intentionally omitted so embedded workspace previews function properly.

### Document & Export Safety
- **Upload & Archive Guards**: `src/lib/docSafety.ts` enforces file-size and zip-entry count limits to defend against oversized uploads and archive expansion bombs.
- **Metadata Scrubbing**: `.docx` imports strip hidden author/editor properties, company/manager fields, custom XML properties, comments, Track Changes revisions, and RSID identifiers prior to indexing and export.
- **XSS-Safe Exports**: Supervisor HTML diff review reports (`src/lib/supervisorReport.ts`) escape all dynamic strings and omit `<script>` tags. Inline SVG sanitization (`src/lib/visualUtils.ts`) removes scripts, event handlers, `<foreignObject>`, and external resource references.
- **Anonymized Manifests**: Shared university manifest blueprints (`src/lib/manifestLibrary.ts`) automatically strip personal author, guide, official, and family names before export.

## Deployment Checklist

1. Set `GEMINI_API_KEY` (and any optional fallback provider env vars from `.env.example`) strictly via host environment secrets.
2. Run behind HTTPS with a reverse proxy (`trust proxy` is set to `1` for accurate client IP rate limiting).
3. Restrict access with authentication or network controls if deploying a shared instance for a thesis shop or department.
4. Keep dependencies updated and run `npm test`, `npm run lint`, and `npm run build` before deploying.
