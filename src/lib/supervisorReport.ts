import type {
  AuditResult,
  EvidenceCard,
  ExternalSimilarityReport,
  PreservationManifest,
  TemplateDocument,
  TopicConfig,
} from '../types/workspace';
import { computeWordDiff } from './diff';
import type { CitationSyncReport, FormattedBibliography } from './citations';
import type { SimilarityReport } from './similarity';
import { buildAiDisclosureAppendix } from './docSafety';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface SupervisorReportInput {
  template: TemplateDocument;
  topic: TopicConfig;
  manifest: PreservationManifest | null;
  evidenceCards: EvidenceCard[];
  rewrittenTexts: Record<string, string>;
  audit: AuditResult | null;
  similarity: SimilarityReport | null;
  externalSimilarityReport?: ExternalSimilarityReport | null;
  citationSync: CitationSyncReport | null;
  bibliography: FormattedBibliography | null;
  includeAiDisclosure: boolean;
}

/**
 * Generates a standalone, printable, zero-script HTML Supervisor Review Report
 * showing executive readiness checks, section-by-section inline diffs, locked-content
 * verification, citation badges, and blank guide feedback lines.
 */
export function buildSupervisorReviewHtml(input: SupervisorReportInput): string {
  const {
    template,
    topic,
    manifest,
    evidenceCards,
    rewrittenTexts,
    audit,
    similarity,
    externalSimilarityReport = null,
    citationSync,
    bibliography,
    includeAiDisclosure,
  } = input;

  const title = topic.title.trim() || template.fileName;
  const dateStr = new Date().toISOString().slice(0, 10);
  const doneCount = template.sections.filter((s) => s.status === 'done' || s.status === 'skipped').length;
  const disclosure = includeAiDisclosure
    ? buildAiDisclosureAppendix(template, manifest, evidenceCards, topic, rewrittenTexts)
    : null;

  const unitById = new Map(template.units.map((u) => [u.id, u]));

  const summaryRows = [
    {
      label: 'Sections Completed / Frozen',
      value: `${doneCount} / ${template.sections.length}`,
      ok: doneCount === template.sections.length,
    },
    {
      label: 'Old-Topic Terms Remaining',
      value: String(audit?.leakages.length ?? 0),
      ok: (audit?.leakages.length ?? 0) === 0,
    },
    {
      label: 'Ethics / Primary-Data Sections Locked',
      value:
        (audit?.unlockedSensitiveSections.length ?? 0) === 0
          ? 'All protected'
          : `${audit?.unlockedSensitiveSections.length} unlocked`,
      ok: (audit?.unlockedSensitiveSections.length ?? 0) === 0,
    },
    {
      label: 'Locked Names, Logos & Seals Intact',
      value: audit ? `${audit.lockedVisualsIntact} / ${audit.lockedVisualsTotal}` : '—',
      ok: audit ? audit.lockedVisualsIntact === audit.lockedVisualsTotal : true,
    },
    {
      label: 'DOI / PubMed Verified Citations',
      value: `${audit?.verifiedCitationsCount ?? 0} / ${audit?.evidenceSourcesLinked ?? 0}`,
      ok: (audit?.verifiedCitationsCount ?? 0) > 0 || (audit?.evidenceSourcesLinked ?? 0) === 0,
    },
    {
      label: 'In-Text Citation Sync',
      value: citationSync
        ? citationSync.missingInBibliography.length === 0
          ? `${citationSync.matchedCount}/${citationSync.inTextCitationsFound} matched`
          : `${citationSync.missingInBibliography.length} missing`
        : '—',
      ok: (citationSync?.missingInBibliography.length ?? 0) === 0,
    },
    {
      label: 'Estimated Source Similarity (5-word local)',
      value: similarity?.hasReferences
        ? `${similarity.overallScorePercent.toFixed(1)}% (${similarity.flaggedUnitsCount} flagged)`
        : 'No reference papers attached',
      ok: !similarity?.hasReferences || similarity.flaggedUnitsCount === 0,
    },
    ...(externalSimilarityReport
      ? [
          {
            label: `External Report (${externalSimilarityReport.provider === 'copyleaks' ? 'Copyleaks' : 'Turnitin'})`,
            value: `${externalSimilarityReport.overallSimilarityPercent.toFixed(1)}%${
              externalSimilarityReport.reportId ? ` · ID ${externalSimilarityReport.reportId}` : ''
            }${externalSimilarityReport.reportDate ? ` · ${externalSimilarityReport.reportDate}` : ''}${
              externalSimilarityReport.topSourceNote ? ` · Top: ${externalSimilarityReport.topSourceNote}` : ''
            }`,
            ok: externalSimilarityReport.overallSimilarityPercent < 15,
          },
        ]
      : []),
    {
      label: 'Student Action Placeholders Left',
      value: String(audit?.studentActionItemsCount ?? 0),
      ok: (audit?.studentActionItemsCount ?? 0) === 0,
    },
  ];

  const sectionsHtml = template.sections
    .map((sec) => {
      const isFrozen = Boolean(
        sec.keepOriginalUnchanged || (sec.sensitive && sec.sensitiveAction === 'keep_original')
      );
      const secUnits = sec.unitIds
        .map((id) => unitById.get(id))
        .filter((u): u is NonNullable<typeof u> => Boolean(u));

      const changedUnits = secUnits.filter(
        (u) => !u.locked && typeof rewrittenTexts[u.id] === 'string' && rewrittenTexts[u.id] !== u.text
      );

      const unitsMarkup = secUnits
        .map((u) => {
          const updated =
            !u.locked && typeof rewrittenTexts[u.id] === 'string' ? rewrittenTexts[u.id] : u.text;
          const changed = updated !== u.text;
          const simUnit = similarity?.hasReferences ? similarity.unitResults[u.id] : undefined;

          const diffHtml = changed
            ? computeWordDiff(u.text, updated)
                .map((tok) => {
                  const safe = escapeHtml(tok.value);
                  if (tok.type === 'remove') return `<del>${safe}</del>`;
                  if (tok.type === 'add') return `<ins>${safe}</ins>`;
                  return safe;
                })
                .join('')
            : escapeHtml(u.text);

          const simBadge =
            simUnit && simUnit.scorePercent > 0
              ? `<span class="badge ${simUnit.level === 'high' ? 'badge-red' : simUnit.level === 'moderate' ? 'badge-amber' : 'badge-slate'}">${simUnit.scorePercent.toFixed(1)}% overlap</span>`
              : '';

          return `<div class="unit-row ${changed ? 'unit-changed' : ''}">
            <div class="unit-meta">
              <span><code>${escapeHtml(u.id)}</code> · ${escapeHtml(u.kind.replace(/_/g, ' '))} · p.${u.pageNumber}${u.locked ? ' · <strong>Locked</strong>' : ''}</span>
              <span>${simBadge}${changed ? '<span class="badge badge-indigo">Edited</span>' : '<span class="badge badge-slate">Unchanged</span>'}</span>
            </div>
            <div class="unit-diff">${diffHtml}</div>
          </div>`;
        })
        .join('\n');

      return `<section class="chapter-card">
        <div class="chapter-head">
          <div>
            <h3>${escapeHtml(sec.title)}</h3>
            <p class="chapter-sub">Pages ${sec.pageStart}–${sec.pageEnd} · ${changedUnits.length}/${secUnits.length} unit(s) revised</p>
          </div>
          <span class="badge ${isFrozen ? 'badge-emerald' : 'badge-slate'}">${isFrozen ? 'Locked Original (Unchanged)' : escapeHtml(sec.status.toUpperCase())}</span>
        </div>
        ${unitsMarkup || '<p class="muted">No editable text units in this section.</p>'}
        <div class="guide-note">
          <strong>Supervisor Review Notes:</strong>
          <div class="note-line"></div>
          <div class="note-line"></div>
        </div>
      </section>`;
    })
    .join('\n');

  const bibHtml =
    bibliography && bibliography.entries.length > 0
      ? `<section class="card">
          <h2>Formatted References (${escapeHtml(bibliography.styleLabel)})</h2>
          <p class="muted">${bibliography.totalCount} linked source(s) · ${bibliography.verifiedCount} programmatically verified via PubMed / Crossref</p>
          <ol class="ref-list">
            ${bibliography.entries
              .map((e) => {
                const badge =
                  e.verificationStatus === 'pubmed_verified'
                    ? ' <span class="badge badge-emerald">PubMed Verified</span>'
                    : e.verificationStatus === 'crossref_verified'
                    ? ' <span class="badge badge-emerald">Crossref DOI Verified</span>'
                    : '';
                return `<li>${escapeHtml(e.text)}${badge}</li>`;
              })
              .join('\n')}
          </ol>
        </section>`
      : '';

  const disclosureHtml = disclosure
    ? `<section class="card">
        <h2>${escapeHtml(disclosure.heading)}</h2>
        <p class="muted"><em>${escapeHtml(disclosure.subtitle)}</em></p>
        ${disclosure.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('\n')}
        <ul>${disclosure.bulletItems.map((b) => `<li>${escapeHtml(b)}</li>`).join('\n')}</ul>
        <p class="muted"><em>${escapeHtml(disclosure.footerNote)}</em></p>
      </section>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Supervisor Review Report — ${escapeHtml(title)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 28px 18px; line-height: 1.55; }
    .container { max-width: 960px; margin: 0 auto; }
    .hero { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; margin-bottom: 18px; }
    .eyebrow { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: #4338ca; }
    h1 { font-size: 22px; margin: 6px 0 4px; }
    h2 { font-size: 16px; margin: 0 0 8px; }
    h3 { font-size: 15px; margin: 0; }
    .muted { color: #64748b; font-size: 12px; margin: 4px 0 0; }
    .card, .chapter-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; margin-bottom: 16px; }
    .grid { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px; }
    .grid td { padding: 8px 10px; border-bottom: 1px solid #f1f5f9; }
    .grid tr:last-child td { border-bottom: 0; }
    .status-ok { color: #047857; font-weight: 600; text-align: right; }
    .status-warn { color: #b45309; font-weight: 600; text-align: right; }
    .chapter-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; border-bottom: 1px solid #e2e8f0; padding-bottom: 10px; margin-bottom: 12px; }
    .chapter-sub { font-size: 12px; color: #64748b; margin: 2px 0 0; }
    .unit-row { padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 8px; margin-bottom: 10px; background: #fff; break-inside: avoid; }
    .unit-changed { border-left: 3px solid #4338ca; }
    .unit-meta { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 11px; color: #64748b; margin-bottom: 6px; }
    .unit-diff { font-size: 13px; white-space: pre-wrap; color: #1e293b; }
    del { background: #fee2e2; color: #991b1b; text-decoration: line-through; padding: 0 2px; border-radius: 2px; }
    ins { background: #d1fae5; color: #065f46; text-decoration: none; padding: 0 2px; border-radius: 2px; }
    .badge { display: inline-block; font-size: 10px; font-weight: 600; padding: 2px 7px; border-radius: 999px; margin-left: 4px; }
    .badge-emerald { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
    .badge-indigo { background: #eef2ff; color: #3730a3; border: 1px solid #c7d2fe; }
    .badge-amber { background: #fffbeb; color: #b45309; border: 1px solid #fde68a; }
    .badge-red { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; }
    .badge-slate { background: #f1f5f9; color: #475569; border: 1px solid #e2e8f0; }
    .guide-note { margin-top: 12px; padding-top: 10px; border-top: 1px dashed #cbd5e1; font-size: 12px; color: #475569; }
    .note-line { height: 22px; border-bottom: 1px solid #cbd5e1; }
    .ref-list { padding-left: 18px; font-size: 12px; }
    .ref-list li { margin-bottom: 6px; }
    .legend { font-size: 12px; color: #475569; margin-top: 10px; }
    .signoff { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 18px; font-size: 12px; }
    .sign-line { margin-top: 32px; border-top: 1px solid #94a3b8; padding-top: 4px; color: #475569; }
    @media print {
      body { background: #fff; padding: 0; }
      .card, .chapter-card, .hero { border-color: #cbd5e1; break-inside: avoid-page; }
      .chapter-card { page-break-inside: auto; }
    }
  </style>
</head>
<body>
  <div class="container">
    <header class="hero">
      <div class="eyebrow">Guide / Supervisor Review Mode · Diff Report</div>
      <h1>${escapeHtml(title)}</h1>
      <p class="muted">Template: ${escapeHtml(template.fileName)} · Citation style: ${escapeHtml(topic.citationStyle)} · Prepared: ${escapeHtml(dateStr)}</p>
      <div class="legend">Legend: <del>removed template text</del> &nbsp; <ins>newly adapted text</ins> &nbsp; Unchanged text shown plain.</div>
    </header>

    <section class="card">
      <h2>Readiness &amp; Academic Integrity Summary</h2>
      <table class="grid">
        <tbody>
          ${summaryRows
            .map(
              (r) => `<tr><td>${escapeHtml(r.label)}</td><td class="${r.ok ? 'status-ok' : 'status-warn'}">${escapeHtml(r.value)}</td></tr>`
            )
            .join('\n')}
        </tbody>
      </table>
    </section>

    ${sectionsHtml}
    ${bibHtml}
    ${disclosureHtml}

    <section class="card">
      <h2>Supervisor Sign-Off</h2>
      <p class="muted">Confirm all revisions, primary data, ethics/IRB approvals, and references meet institutional submission standards.</p>
      <div class="signoff">
        <div class="sign-line">Student Name &amp; Signature / Date</div>
        <div class="sign-line">Guide / Supervisor Name &amp; Signature / Date</div>
      </div>
    </section>
  </div>
</body>
</html>`;
}
