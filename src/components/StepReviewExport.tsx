import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FileDiff,
  FileSearch,
  GitBranch,
  Loader2,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Ruler,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Unlock,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AuditResult,
  DocumentPrecisionSummary,
  EditPolicy,
  EvidenceCard,
  ExternalSimilarityReport,
  PreservationManifest,
  ReferenceFile,
  RewriteMode,
  SvgChartSpec,
  TemplateDocument,
  TextUnit,
  TopicConfig,
} from '../types/workspace';
import {
  getUnitLockReason,
  isUnitEditable,
  type BulkUnitLockMode,
} from '../lib/editControls';
import { annotateDiffText, computeWordDiff, type AnnotatedDiffKind } from '../lib/diff';
import { countWords } from '../lib/docxXml';
import { computeDocumentSummary } from '../lib/documentStats';
import { ReviewSummaryCard } from './ReviewSummaryCard';
import { buildSvgMarkupString, SvgChartPreview } from '../lib/svgChartRenderer';
import { sanitizeCsvOrFilename } from '../lib/audit';
import { buildAiDisclosureAppendix } from '../lib/docSafety';
import {
  buildReferenceNgramIndex,
  computeSimilarityReport,
  getMatchedHighlightSegments,
} from '../lib/similarity';
import {
  auditCitationConsistency,
  buildBibtexExport,
  buildFormattedBibliography,
  buildRisExport,
} from '../lib/citations';
import { buildSupervisorReviewHtml } from '../lib/supervisorReport';
import {
  inspectDocumentFormatCompliance,
  UNIVERSITY_FORMAT_PRESETS,
  type UniversityFormatPresetId,
} from '../lib/formatCompliance';
import { ExternalSimilarityCard } from './ExternalSimilarityCard';

type ReviewViewMode = 'side-by-side' | 'diff' | 'a4-preview';

interface StepReviewExportProps {
  template: TemplateDocument | null;
  topic: TopicConfig;
  manifest?: PreservationManifest | null;
  evidenceCards?: EvidenceCard[];
  references?: ReferenceFile[];
  audit: AuditResult | null;
  rewrittenTexts: Record<string, string>;
  includeBibliography?: boolean;
  onToggleBibliography?: (include: boolean) => void;
  includeAiDisclosure?: boolean;
  onToggleAiDisclosure?: (include: boolean) => void;
  externalSimilarityReport?: ExternalSimilarityReport | null;
  onChangeExternalSimilarityReport?: (next: ExternalSimilarityReport | null) => void;
  onLockAllSensitiveSections?: () => void;
  onParaphraseUnit?: (unitId: string, matchedPhrases: string[]) => Promise<void>;
  onRewriteSingleUnit?: (unitId: string) => Promise<void>;
  onUseRealDataForSection?: (sectionId: string) => void;
  precisionSummary?: DocumentPrecisionSummary | null;
  onReplaceAllUngroundedNumbers?: () => void;
  onKeepAllFlaggedOriginal?: () => void;
  onBulkRewriteFlaggedUnits?: () => Promise<void>;
  isBulkRewritingFlagged?: boolean;
  onRenumberCitations?: () => { style: string; unitsUpdated: number; citationsRenumbered: number } | null;
  selectedSectionId: string | null;
  focusedUnitId: string | null;
  isFixingLeakage: boolean;
  onSelectSection: (sectionId: string) => void;
  onJumpToUnit: (sectionId: string, unitId: string) => void;
  onEditUnitText: (unitId: string, nextText: string) => void;
  onResetUnit: (unitId: string) => void;
  onRunSectionWithMode: (sectionId: string, mode: RewriteMode) => Promise<void>;
  onFixRemainingLeakages: () => Promise<void>;
  onDownloadDocx: () => Promise<void>;
  isExportingDocx: boolean;
  isBuildingRemaining?: boolean;
  errorMessage?: string | null;
  onBuildRemainingSections?: () => Promise<void>;
  onUpdateSectionChartSpec: (sectionId: string, chartSpec: SvgChartSpec | undefined) => void;
  onSaveProject: () => void;
  editPolicy?: EditPolicy;
  onToggleUnitLock?: (unitId: string, locked: boolean) => void;
  onBulkUnitLockInSection?: (sectionId: string, mode: BulkUnitLockMode) => void;
}

export const StepReviewExport: React.FC<StepReviewExportProps> = ({
  template,
  topic,
  manifest = null,
  evidenceCards = [],
  references = [],
  audit,
  rewrittenTexts,
  includeBibliography = true,
  onToggleBibliography,
  includeAiDisclosure = true,
  onToggleAiDisclosure,
  externalSimilarityReport = null,
  onChangeExternalSimilarityReport,
  onLockAllSensitiveSections,
  onParaphraseUnit,
  onRewriteSingleUnit,
  onUseRealDataForSection,
  precisionSummary = null,
  onReplaceAllUngroundedNumbers,
  onKeepAllFlaggedOriginal,
  onBulkRewriteFlaggedUnits,
  isBulkRewritingFlagged = false,
  onRenumberCitations,
  selectedSectionId,
  focusedUnitId,
  isFixingLeakage,
  onSelectSection,
  onJumpToUnit,
  onEditUnitText,
  onResetUnit,
  onRunSectionWithMode,
  onFixRemainingLeakages,
  onDownloadDocx,
  isExportingDocx,
  isBuildingRemaining,
  errorMessage,
  onBuildRemainingSections,
  onUpdateSectionChartSpec,
  onSaveProject,
  editPolicy,
  onToggleUnitLock,
  onBulkUnitLockInSection,
}) => {
  const [viewMode, setViewMode] = useState<ReviewViewMode>('side-by-side');
  const [unitFilter, setUnitFilter] = useState<'all' | 'flagged' | 'editable' | 'locked'>('all');
  const [rewritingUnitId, setRewritingUnitId] = useState<string | null>(null);
  const [unitActionError, setUnitActionError] = useState<string | null>(null);
  const [auditPanel, setAuditPanel] = useState<'none' | 'leakages' | 'actions'>('none');
  const [similarityOpen, setSimilarityOpen] = useState(false);
  const [excludeQuotesAndRefs, setExcludeQuotesAndRefs] = useState(true);
  const [citationOpen, setCitationOpen] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [formatPresetId, setFormatPresetId] = useState<UniversityFormatPresetId>(() => {
    const style = (topic.citationStyle || '').toLowerCase();
    if (style.includes('vancouver')) return 'medical_inc_mgr';
    if (style.includes('apa')) return 'apa_7';
    if (style.includes('ieee')) return 'anna_univ';
    return 'anna_univ';
  });
  const [exportChecklistOpen, setExportChecklistOpen] = useState(false);
  const [paraphrasingUnitId, setParaphrasingUnitId] = useState<string | null>(null);
  const [paraphraseError, setParaphraseError] = useState<string | null>(null);
  const [renumberNote, setRenumberNote] = useState<string | null>(null);
  const [flowchartOpen, setFlowchartOpen] = useState(false);
  const [draftFlowTitle, setDraftFlowTitle] = useState('');
  const [draftFlowSubtitle, setDraftFlowSubtitle] = useState('');
  const [draftFlowNote, setDraftFlowNote] = useState('');
  const [draftFlowSteps, setDraftFlowSteps] = useState<Array<{ label: string; note: string }>>([]);

  const nonEmptyReferences = useMemo(
    () => references.filter((r) => r.text && r.text.trim().length > 0),
    [references]
  );

  const referenceIndex = useMemo(
    () => buildReferenceNgramIndex(nonEmptyReferences, 5),
    [nonEmptyReferences]
  );

  const similarityReport = useMemo(() => {
    if (!template) return null;
    return computeSimilarityReport(template, rewrittenTexts, nonEmptyReferences, 5, referenceIndex, {
      excludeQuotesAndRefs,
    });
  }, [template, rewrittenTexts, nonEmptyReferences, referenceIndex, excludeQuotesAndRefs]);

  const bibliography = useMemo(
    () => buildFormattedBibliography(evidenceCards, topic.citationStyle),
    [evidenceCards, topic.citationStyle]
  );

  const citationSync = useMemo(() => {
    if (!template) return null;
    return auditCitationConsistency(template, rewrittenTexts, evidenceCards);
  }, [template, rewrittenTexts, evidenceCards]);

  const formatReport = useMemo(() => {
    if (!template) return null;
    return inspectDocumentFormatCompliance(template, formatPresetId);
  }, [template, formatPresetId]);

  const summaryStats = useMemo(() => {
    if (!template) return null;
    return computeDocumentSummary(template, rewrittenTexts);
  }, [template, rewrittenTexts]);

  const activeSection = useMemo(() => {
    if (!template || template.sections.length === 0) return null;
    return template.sections.find((s) => s.id === selectedSectionId) ?? template.sections[0];
  }, [template, selectedSectionId]);

  const activeUnits = useMemo(() => {
    if (!template || !activeSection) return [];
    const set = new Set(activeSection.unitIds);
    return template.units.filter((u) => set.has(u.id));
  }, [template, activeSection]);

  const lockedEntityValues = useMemo(
    () => (manifest?.lockedEntities ?? []).filter((e) => e.locked).map((e) => e.value),
    [manifest]
  );

  const visibleUnits = useMemo(() => {
    if (unitFilter === 'all') return activeUnits;
    if (unitFilter === 'flagged') {
      if (!precisionSummary) return activeUnits;
      return activeUnits.filter((u) => precisionSummary.byUnit[u.id]?.status === 'flagged');
    }
    if (unitFilter === 'editable') {
      return activeUnits.filter((u) => isUnitEditable(u, activeSection, editPolicy));
    }
    return activeUnits.filter((u) => !isUnitEditable(u, activeSection, editPolicy));
  }, [activeUnits, unitFilter, precisionSummary, activeSection, editPolicy]);

  const handleRewriteUnitClick = async (unitId: string) => {
    if (!onRewriteSingleUnit) return;
    setUnitActionError(null);
    setRewritingUnitId(unitId);
    try {
      await onRewriteSingleUnit(unitId);
    } catch (err) {
      setUnitActionError(err instanceof Error ? err.message : 'Unable to rewrite this unit.');
    } finally {
      setRewritingUnitId(null);
    }
  };

  const handleJumpToFirstFlagged = () => {
    if (!template || !precisionSummary || precisionSummary.flaggedUnitIds.length === 0) return;
    const firstId = precisionSummary.flaggedUnitIds[0];
    const unit = template.units.find((u) => u.id === firstId);
    if (!unit) return;
    setUnitFilter('flagged');
    if (viewMode === 'a4-preview') setViewMode('side-by-side');
    onJumpToUnit(unit.sectionId, unit.id);
  };

  const annotatedSegmentClass = (kind: AnnotatedDiffKind): string => {
    switch (kind) {
      case 'unverified_citation':
        return 'bg-red-200 text-red-950 font-semibold underline decoration-red-600 rounded px-0.5';
      case 'ungrounded_number':
        return 'bg-amber-200 text-amber-950 font-semibold underline decoration-amber-600 rounded px-0.5';
      case 'locked_entity':
        return 'bg-indigo-100 text-indigo-900 font-medium rounded px-0.5';
      case 'citation':
        return 'bg-sky-100 text-sky-900 rounded px-0.5';
      case 'number':
        return 'bg-slate-200/80 text-slate-900 rounded px-0.5';
      default:
        return '';
    }
  };

  const annotatedSegmentTitle = (kind: AnnotatedDiffKind): string | undefined => {
    switch (kind) {
      case 'unverified_citation':
        return 'Unverified citation — check source';
      case 'ungrounded_number':
        return 'Unverified figure — not found in Evidence Sheet, notes, or original';
      case 'locked_entity':
        return 'Locked entity (must remain verbatim)';
      case 'citation':
        return 'Verified citation';
      case 'number':
        return 'Grounded figure or date';
      default:
        return undefined;
    }
  };

  const pagesForPrint = useMemo(() => {
    if (!template) return [];
    const byPage = new Map<number, TextUnit[]>();
    for (const u of template.units) {
      if (u.kind === 'header' || u.kind === 'footer') continue;
      const list = byPage.get(u.pageNumber) ?? [];
      list.push(u);
      byPage.set(u.pageNumber, list);
    }
    for (const pg of template.pdfPages ?? []) {
      if (pg.keepOriginalPage && !byPage.has(pg.pageNumber)) {
        byPage.set(pg.pageNumber, []);
      }
    }
    return Array.from(byPage.entries()).sort((a, b) => a[0] - b[0]);
  }, [template]);

  if (!template) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600">
        Load a template document first to review and export.
      </div>
    );
  }

  const handleDownloadSvg = (spec: NonNullable<NonNullable<typeof activeSection>['chartSpec']>) => {
    const svgStr = buildSvgMarkupString(spec);
    const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizeCsvOrFilename(spec.title)}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const deriveFlowStepsFromText = (texts: string[]): Array<{ label: string; note: string }> => {
    const cleaned = texts
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) {
      return [
        { label: 'Define Problem', note: 'Study objective' },
        { label: 'Sample & Tool', note: 'Participants' },
        { label: 'Data Collection', note: 'Survey / audit' },
        { label: 'Analysis', note: 'Summary stats' },
      ];
    }
    const sentences = cleaned
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 12);
    const chosen = sentences.slice(0, 4);
    if (chosen.length < 2) {
      const clauses = cleaned
        .split(/[,;:]\s+/)
        .map((c) => c.trim())
        .filter((c) => c.length >= 6);
      chosen.splice(0, chosen.length, ...clauses.slice(0, 4));
    }
    return (chosen.length > 0 ? chosen : ['Study Input', 'Data Collection', 'Analysis']).map(
      (s, idx) => {
        const words = s.split(/\s+/);
        const label = words.slice(0, 3).join(' ').replace(/[.,;:]+$/, '');
        const note = words.slice(3, 6).join(' ').replace(/[.,;:]+$/, '') || `Stage ${idx + 1}`;
        return {
          label: label.slice(0, 22) || `Stage ${idx + 1}`,
          note: note.slice(0, 22),
        };
      }
    );
  };

  const openFlowchartEditor = () => {
    if (!activeSection) return;
    if (activeSection.chartSpec) {
      setDraftFlowTitle(activeSection.chartSpec.title);
      setDraftFlowSubtitle(activeSection.chartSpec.subtitle);
      setDraftFlowNote(activeSection.chartSpec.dataSourceNote);
      setDraftFlowSteps(
        activeSection.chartSpec.items.map((it) => ({
          label: it.label,
          note: it.note ?? '',
        }))
      );
    } else {
      const texts = activeUnits
        .filter((u) => u.kind !== 'heading')
        .map((u) => (!u.locked && rewrittenTexts[u.id] ? rewrittenTexts[u.id] : u.text));
      setDraftFlowTitle(`${activeSection.title} — Flowchart`.slice(0, 64));
      setDraftFlowSubtitle((topic.title || 'Adapted study workflow').slice(0, 72));
      setDraftFlowNote('Generated locally from section text (no external image API).');
      setDraftFlowSteps(deriveFlowStepsFromText(texts));
    }
    setFlowchartOpen(true);
  };

  const handleAutoFillFlowSteps = () => {
    const texts = activeUnits
      .filter((u) => u.kind !== 'heading')
      .map((u) => (!u.locked && rewrittenTexts[u.id] ? rewrittenTexts[u.id] : u.text));
    setDraftFlowSteps(deriveFlowStepsFromText(texts));
  };

  const handleSaveFlowchart = () => {
    if (!activeSection) return;
    const validSteps = draftFlowSteps
      .map((st, idx) => ({
        label: st.label.trim() || `Step ${idx + 1}`,
        note: st.note.trim(),
        value: idx + 1,
      }))
      .slice(0, 6);
    if (validSteps.length === 0) return;
    const spec: SvgChartSpec = {
      id: activeSection.chartSpec?.id ?? `local-flow-${activeSection.id}-${Date.now()}`,
      title: draftFlowTitle.trim() || `${activeSection.title} Flowchart`,
      subtitle: draftFlowSubtitle.trim() || 'Study workflow diagram',
      chartType: 'process_flow',
      dataSourceNote: draftFlowNote.trim() || 'Local vector flowchart',
      items: validSteps,
    };
    onUpdateSectionChartSpec(activeSection.id, spec);
    setFlowchartOpen(false);
  };

  const keptOrReplacedVisuals = template.assets.filter(
    (a) =>
      (a.isSnippedFromPdf && Boolean(a.dataUrl)) ||
      (a.action === 'upload_replacement' && Boolean(a.replacementDataUrl))
  );

  const renderA4Pages = () => {
    const emblemAsset = template.assets.find(
      (a) => a.category === 'LOGO_SEAL' && (a.replacementDataUrl || a.dataUrl)
    );
    const headerLine = template.headerPreview[0] || '';
    const footerLine = template.footerPreview[0] || '';
    const pdfPageByNum = new Map((template.pdfPages ?? []).map((p) => [p.pageNumber, p]));

    return pagesForPrint.map(([pageNum, units]) => {
      const frozenPdfPage = pdfPageByNum.get(pageNum);
      if (frozenPdfPage?.keepOriginalPage && frozenPdfPage.dataUrl) {
        return (
          <article key={pageNum} className="a4-page flex flex-col items-center justify-center">
            <img
              src={frozenPdfPage.dataUrl}
              alt={`Original PDF page ${pageNum}`}
              className="w-full h-full object-contain"
            />
          </article>
        );
      }

      const pageCharts = template.sections.filter(
        (s) => s.chartSpec && s.pageStart <= pageNum && s.pageEnd >= pageNum
      );

      const pageVisuals = keptOrReplacedVisuals.filter(
        (a) => a.pageNumber === pageNum && a.category !== 'LOGO_SEAL'
      );

      const blocks: Array<
        { type: 'unit'; unit: TextUnit } | { type: 'table'; tableId: string; cells: TextUnit[] }
      > = [];
      let i = 0;
      while (i < units.length) {
        const u = units[i];
        if (u.kind === 'table_cell' && u.tableId) {
          const tableId = u.tableId;
          const cells: TextUnit[] = [];
          while (i < units.length && units[i].tableId === tableId) {
            cells.push(units[i]);
            i += 1;
          }
          blocks.push({ type: 'table', tableId, cells });
          continue;
        }
        blocks.push({ type: 'unit', unit: u });
        i += 1;
      }

      return (
        <article key={pageNum} className="a4-page">
          {headerLine && (
            <div className="text-[10px] text-slate-500 text-right border-b border-slate-200 pb-2 mb-5">
              {headerLine}
            </div>
          )}

          {pageNum === 1 && emblemAsset && (emblemAsset.replacementDataUrl || emblemAsset.dataUrl) && (
            <div className="flex justify-center mb-6">
              <img
                src={emblemAsset.replacementDataUrl || emblemAsset.dataUrl}
                alt={emblemAsset.name}
                referrerPolicy="no-referrer"
                className="h-24 w-auto object-contain"
              />
            </div>
          )}

          <div className="flex-1 space-y-3 text-[12pt] leading-relaxed text-slate-900">
            {blocks.map((block, bIdx) => {
              if (block.type === 'table') {
                const rowMap = new Map<number, TextUnit[]>();
                for (const c of block.cells) {
                  const r = c.rowIndex ?? 0;
                  const arr = rowMap.get(r) ?? [];
                  arr.push(c);
                  rowMap.set(r, arr);
                }
                const rows = Array.from(rowMap.entries()).sort((a, b) => a[0] - b[0]);
                return (
                  <table key={`${block.tableId}-${bIdx}`} className="w-full border-collapse my-4 text-[10pt]">
                    <tbody>
                      {rows.map(([rIdx, rCells]) => (
                        <tr key={rIdx}>
                          {rCells
                            .sort((a, b) => (a.colIndex ?? 0) - (b.colIndex ?? 0))
                            .map((cell) => {
                              const txt =
                                !cell.locked && rewrittenTexts[cell.id]
                                  ? rewrittenTexts[cell.id]
                                  : cell.text;
                              const CellTag = rIdx === 0 ? 'th' : 'td';
                              return (
                                <CellTag
                                  key={cell.id}
                                  className={`border border-slate-300 px-2.5 py-1.5 text-left ${
                                    rIdx === 0 ? 'bg-slate-100 font-semibold' : ''
                                  }`}
                                >
                                  {txt}
                                </CellTag>
                              );
                            })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                );
              }

              const u = block.unit;
              const txt = !u.locked && rewrittenTexts[u.id] ? rewrittenTexts[u.id] : u.text;
              const alignClass =
                u.style?.alignment === 'center'
                  ? 'text-center'
                  : u.style?.alignment === 'right'
                  ? 'text-right'
                  : u.style?.alignment === 'justify'
                  ? 'text-justify'
                  : 'text-left';

              if (u.kind === 'heading') {
                return (
                  <h2
                    key={u.id}
                    className={`font-bold text-slate-900 ${alignClass} ${
                      u.headingLevel === 1 ? 'text-[15pt] mt-4 mb-2' : 'text-[12.5pt] mt-3 mb-1'
                    }`}
                  >
                    {txt}
                  </h2>
                );
              }
              if (u.kind === 'caption') {
                return (
                  <p key={u.id} className={`text-[10pt] italic text-slate-600 ${alignClass}`}>
                    {txt}
                  </p>
                );
              }
              return (
                <p
                  key={u.id}
                  className={`${alignClass} ${u.style?.bold ? 'font-semibold' : ''} ${
                    u.style?.italic ? 'italic' : ''
                  }`}
                >
                  {txt}
                </p>
              );
            })}

            {pageVisuals.map((asset) => {
              const src =
                asset.action === 'upload_replacement' && asset.replacementDataUrl
                  ? asset.replacementDataUrl
                  : asset.dataUrl;
              if (!src) return null;
              return (
                <figure key={asset.id} className="my-5 p-3 border border-slate-200 rounded-lg bg-white text-center">
                  <img
                    src={src}
                    alt={asset.name}
                    referrerPolicy="no-referrer"
                    className="max-h-[340px] mx-auto object-contain"
                  />
                  <figcaption className="text-[9.5pt] italic text-slate-600 mt-2">
                    {asset.name}
                  </figcaption>
                </figure>
              );
            })}

            {pageCharts.map((sec) =>
              sec.chartSpec ? (
                <div key={sec.chartSpec.id} className="pt-4">
                  <SvgChartPreview spec={sec.chartSpec} />
                </div>
              ) : null
            )}
          </div>

          <div className="mt-6 pt-2 border-t border-slate-200 flex items-center justify-between text-[9.5px] text-slate-500">
            <span className="truncate">{footerLine || topic.title}</span>
            <span className="tabular-nums shrink-0 ml-4">Page {pageNum}</span>
          </div>
        </article>
      );
    });
  };

  const disclosurePreview = includeAiDisclosure
    ? buildAiDisclosureAppendix(template, manifest, evidenceCards, topic, rewrittenTexts)
    : null;

  const handleDownloadTextFile = (content: string, ext: 'bib' | 'ris', mime: string) => {
    if (!content.trim()) return;
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizeCsvOrFilename(topic.title.slice(0, 48) || template.fileName.replace(/\.[^.]+$/, ''))}_refs.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleParaphraseClick = async (unitId: string, matchedPhrases: string[]) => {
    if (!onParaphraseUnit) return;
    setParaphrasingUnitId(unitId);
    setParaphraseError(null);
    try {
      await onParaphraseUnit(unitId, matchedPhrases);
    } catch (err) {
      setParaphraseError(
        err instanceof Error ? err.message : 'Could not paraphrase this unit right now.'
      );
    } finally {
      setParaphrasingUnitId(null);
    }
  };

  const renderBibliographyPage = () => {
    if (!includeBibliography || bibliography.entries.length === 0) return null;
    return (
      <article key="formatted-bibliography-page" className="a4-page">
        <div className="flex-1 space-y-3 text-[10.5pt] leading-relaxed text-slate-900">
          <div className="border-b border-slate-200 pb-2.5">
            <h2 className="font-bold text-[14pt] text-slate-900">
              {bibliography.heading} ({bibliography.styleLabel})
            </h2>
            <p className="text-[9.5pt] text-slate-500 mt-0.5">
              {bibliography.totalCount} linked source{bibliography.totalCount === 1 ? '' : 's'} ({bibliography.verifiedCount} verified via PubMed / Crossref)
            </p>
          </div>
          <ol className="space-y-2.5 pl-0 list-none">
            {bibliography.entries.map((entry) => (
              <li key={entry.cardId} className="pl-6 -indent-6 text-[10pt]">
                {entry.text}
              </li>
            ))}
          </ol>
        </div>
        <div className="mt-6 pt-2 border-t border-slate-200 flex items-center justify-between text-[9.5px] text-slate-500">
          <span className="truncate">{topic.title || template.fileName}</span>
          <span className="shrink-0 ml-4">References</span>
        </div>
      </article>
    );
  };

  const renderDisclosurePage = () => {
    if (!disclosurePreview) return null;
    return (
      <article key="ai-disclosure-appendix" className="a4-page">
        <div className="flex-1 space-y-4 text-[11pt] leading-relaxed text-slate-900">
          <div className="border-b border-slate-200 pb-3">
            <h2 className="font-bold text-[14pt] text-slate-900">{disclosurePreview.heading}</h2>
            <p className="text-[9.5pt] italic text-slate-500 mt-1">{disclosurePreview.subtitle}</p>
          </div>
          {disclosurePreview.paragraphs.map((p, idx) => (
            <p key={idx}>{p}</p>
          ))}
          <ul className="list-disc pl-5 space-y-1.5 text-[10.5pt]">
            {disclosurePreview.bulletItems.map((b, idx) => (
              <li key={idx}>{b}</li>
            ))}
          </ul>
          <p className="text-[9.5pt] italic text-slate-500 pt-4 border-t border-slate-100">
            {disclosurePreview.footerNote}
          </p>
        </div>
        <div className="mt-6 pt-2 border-t border-slate-200 flex items-center justify-between text-[9.5px] text-slate-500">
          <span className="truncate">{topic.title || template.fileName}</span>
          <span className="shrink-0 ml-4">Appendix</span>
        </div>
      </article>
    );
  };

  return (
    <>
      <div className="no-print space-y-6">
        {/* Header & Export Actions */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
              4. Review &amp; Export
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {template.format === 'docx'
                ? 'Lossless .docx export keeps margins, fonts, word/media/* emblems, headers, and footers untouched byte-for-byte.'
                : 'Rebuilt A4 .docx and print-ready PDF preserve extracted emblems, snipped graphics, frozen original pages, and local flowcharts.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onSaveProject}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              <Save className="w-4 h-4" />
              <span>Save Progress</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const html = buildSupervisorReviewHtml({
                  template,
                  topic,
                  manifest,
                  evidenceCards,
                  rewrittenTexts,
                  audit,
                  similarity: similarityReport,
                  externalSimilarityReport,
                  citationSync,
                  bibliography,
                  includeAiDisclosure,
                });
                const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${sanitizeCsvOrFilename(topic.title.slice(0, 48) || template.fileName.replace(/\.[^.]+$/, ''))}_SupervisorReview.html`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              title="Export standalone printable diff report for your supervisor or guide"
            >
              <FileDiff className="w-4 h-4" />
              <span>Supervisor Diff</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              <span>Print / Save A4 PDF</span>
            </button>
            <button
              type="button"
              onClick={() => setExportChecklistOpen(true)}
              disabled={isExportingDocx}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 disabled:opacity-60 whitespace-nowrap"
            >
              {isExportingDocx ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              <span>Download Edited .docx</span>
            </button>
          </div>
        </div>

        {errorMessage && (
          <div role="alert" className="p-4 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
            {errorMessage}
          </div>
        )}

        {/* Document Summary Card */}
        {summaryStats && <ReviewSummaryCard stats={summaryStats} />}

        {/* Export Disclosure Toggle */}
        {onToggleAiDisclosure && (
          <label className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-white border border-slate-200 text-xs text-slate-700 cursor-pointer">
            <div className="flex items-center gap-2.5 min-w-0">
              <input
                type="checkbox"
                checked={includeAiDisclosure}
                onChange={(e) => onToggleAiDisclosure(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600 shrink-0"
              />
              <span>
                <strong className="text-slate-900">Include AI Assistance Disclosure Appendix</strong> on exported .docx and A4 PDF (recommended for university &amp; journal compliance)
              </span>
            </div>
            <span className="text-[11px] font-medium text-emerald-700 whitespace-nowrap shrink-0">
              {includeAiDisclosure ? 'Included' : 'Off'}
            </span>
          </label>
        )}

        {/* Unlocked primary data / ethics warning */}
        {audit && audit.unlockedSensitiveSections.length > 0 && (
          <div
            role="alert"
            className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900"
          >
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <span>
                <strong>{audit.unlockedSensitiveSections.length}</strong> primary data or ethics{' '}
                {audit.unlockedSensitiveSections.length === 1 ? 'section is' : 'sections are'} unlocked (
                {audit.unlockedSensitiveSections.map((s) => s.sectionTitle).join(', ')}). Lock before exporting if those contain approvals, consent forms, or real participant results.
              </span>
            </div>
            {onLockAllSensitiveSections && (
              <button
                type="button"
                onClick={onLockAllSensitiveSections}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-amber-700 rounded-lg hover:bg-amber-800 whitespace-nowrap shrink-0"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Lock Sensitive</span>
              </button>
            )}
          </div>
        )}

        {(() => {
          const unfinished = template.sections.filter((s) => s.status !== 'done' && s.status !== 'skipped');
          if (unfinished.length === 0) return null;
          return (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900">
              <span>
                <strong>{unfinished.length}</strong> section{unfinished.length === 1 ? '' : 's'} still show original template text. You can export your .docx now (untouched sections stay intact) or finish building them automatically.
              </span>
              {onBuildRemainingSections && (
                <button
                  type="button"
                  onClick={onBuildRemainingSections}
                  disabled={isBuildingRemaining}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  {isBuildingRemaining ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  <span>{isBuildingRemaining ? 'Building…' : 'Build Remaining Sections'}</span>
                </button>
              )}
            </div>
          );
        })()}

        {/* Concise Quality Audit Summary Bar */}
        {audit && (
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-slate-200 lg:divide-x">
              {/* Old-topic words left */}
              <div className="p-4 flex items-center justify-between gap-2 border-b border-r lg:border-b-0 lg:border-r-0 border-slate-200">
                <div>
                  <div className="text-xs font-medium text-slate-500">Old-topic words left</div>
                  <div
                    className={`mt-1 text-xl font-bold tabular-nums ${
                      audit.leakages.length === 0 ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {audit.leakages.length}
                  </div>
                </div>
                {audit.leakages.length > 0 ? (
                  <div className="flex flex-col items-end gap-1">
                    <button
                      type="button"
                      onClick={onFixRemainingLeakages}
                      disabled={isFixingLeakage}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-red-700 rounded-md hover:bg-red-800 disabled:opacity-60 whitespace-nowrap"
                    >
                      {isFixingLeakage ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Wrench className="w-3 h-3" />
                      )}
                      <span>Clean Remaining</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setAuditPanel((p) => (p === 'leakages' ? 'none' : 'leakages'))
                      }
                      className="inline-flex items-center gap-0.5 text-[11px] text-slate-600 hover:text-slate-900"
                    >
                      <span>View</span>
                      {auditPanel === 'leakages' ? (
                        <ChevronUp className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                ) : (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                )}
              </div>

              {/* Locked names, logos & seals */}
              <div className="p-4 flex items-center justify-between gap-2 border-b lg:border-b-0 border-slate-200">
                <div>
                  <div className="text-xs font-medium text-slate-500">
                    Locked names, logos &amp; seals intact
                  </div>
                  <div
                    className={`mt-1 text-xl font-bold tabular-nums ${
                      audit.lockedVisualsIntact === audit.lockedVisualsTotal
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                    }`}
                  >
                    {audit.lockedVisualsIntact} / {audit.lockedVisualsTotal}
                  </div>
                </div>
                <CheckCircle2
                  className={`w-5 h-5 shrink-0 ${
                    audit.lockedVisualsIntact === audit.lockedVisualsTotal
                      ? 'text-emerald-600'
                      : 'text-amber-500'
                  }`}
                />
              </div>

              {/* Evidence-backed sources linked */}
              <div className="p-4 flex items-center justify-between gap-2 border-r lg:border-r-0 border-slate-200">
                <div>
                  <div className="text-xs font-medium text-slate-500">
                    Sources linked (DOI verified)
                  </div>
                  <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
                    {audit.evidenceSourcesLinked}
                    <span className="text-xs font-medium text-emerald-700 ml-1.5">
                      ({audit.verifiedCitationsCount} verified)
                    </span>
                  </div>
                </div>
                <Sparkles className="w-5 h-5 text-indigo-600 shrink-0" />
              </div>

              {/* Student action items remaining */}
              <div className="p-4 flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-medium text-slate-500">
                    Student action items remaining
                  </div>
                  <div
                    className={`mt-1 text-xl font-bold tabular-nums ${
                      audit.studentActionItemsCount === 0 ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {audit.studentActionItemsCount}
                  </div>
                </div>
                {audit.placeholders.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setAuditPanel((p) => (p === 'actions' ? 'none' : 'actions'))}
                    className="inline-flex items-center gap-0.5 text-xs font-medium text-amber-800 hover:underline whitespace-nowrap"
                  >
                    <span>Review</span>
                    {auditPanel === 'actions' ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                ) : (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                )}
              </div>
            </div>

            {auditPanel === 'leakages' && audit.leakages.length > 0 && (
              <div className="border-t border-slate-200 bg-red-50/40 p-4 max-h-56 overflow-y-auto space-y-2">
                <div className="text-xs font-semibold text-red-900">
                  Old-topic words to clean (click to jump &amp; edit)
                </div>
                <ul className="divide-y divide-red-100">
                  {audit.leakages.map((l) => (
                    <li key={l.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <span className="font-semibold text-red-800">&ldquo;{l.term}&rdquo;</span>
                        <span className="text-slate-500"> · {l.sectionTitle} (p.{l.pageNumber})</span>
                        <p className="text-slate-600 truncate mt-0.5">{l.snippet}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setViewMode('side-by-side');
                          onJumpToUnit(l.sectionId, l.unitId);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-indigo-800 bg-white border border-indigo-200 rounded-md hover:bg-indigo-50 shrink-0"
                      >
                        <span>Jump</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {auditPanel === 'actions' && audit.placeholders.length > 0 && (
              <div className="border-t border-slate-200 bg-amber-50/40 p-4 max-h-56 overflow-y-auto space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Items needing your real data or local verification</span>
                </div>
                <ul className="divide-y divide-amber-100">
                  {audit.placeholders.map((p, idx) => (
                    <li key={`${p.unitId}-${idx}`} className="py-2 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <span className="font-semibold text-amber-900">{p.sectionTitle} (p.{p.pageNumber})</span>
                        <p className="text-slate-700 truncate mt-0.5">{p.text}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setViewMode('side-by-side');
                          onJumpToUnit(p.sectionId, p.unitId);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-indigo-800 bg-white border border-indigo-200 rounded-md hover:bg-indigo-50 shrink-0"
                      >
                        <span>Jump</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {/* Real-Time Source Similarity Estimator */}
        {similarityReport && (
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <FileSearch
                  className={`w-4 h-4 shrink-0 ${
                    !similarityReport.hasReferences
                      ? 'text-slate-400'
                      : similarityReport.overallLevel === 'high'
                      ? 'text-red-600'
                      : similarityReport.overallLevel === 'moderate'
                      ? 'text-amber-600'
                      : 'text-emerald-600'
                  }`}
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-900">
                    <span>Estimated Source Similarity</span>
                    {similarityReport.hasReferences ? (
                      <span
                        className={`tabular-nums font-bold ${
                          similarityReport.overallLevel === 'high'
                            ? 'text-red-700'
                            : similarityReport.overallLevel === 'moderate'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {similarityReport.overallScorePercent.toFixed(1)}%
                      </span>
                    ) : (
                      <span className="font-normal text-slate-500">
                        Upload research papers in Step 1 to enable live checks
                      </span>
                    )}
                  </div>
                  {similarityReport.hasReferences && (
                    <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                      Live 5-word overlap across {similarityReport.unitsChecked} editable unit
                      {similarityReport.unitsChecked === 1 ? '' : 's'} vs.{' '}
                      {similarityReport.referenceCount} paper
                      {similarityReport.referenceCount === 1 ? '' : 's'}
                      {similarityReport.flaggedUnitsCount > 0
                        ? ` · ${similarityReport.flaggedUnitsCount} flagged for paraphrasing`
                        : ' · No notable verbatim overlap'}
                    </div>
                  )}
                </div>
              </div>

              {similarityReport.hasReferences && (
                <button
                  type="button"
                  onClick={() => setSimilarityOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:text-indigo-900 whitespace-nowrap shrink-0"
                >
                  <span>{similarityOpen ? 'Hide Details' : 'View Breakdown'}</span>
                  {similarityOpen ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
            </div>

            {similarityReport.hasReferences && similarityOpen && (
              <div className="border-t border-slate-200 bg-slate-50/70 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-[11px] text-slate-600 max-w-2xl">
                    Local real-time n-gram estimator comparing rewritten units against your uploaded reference files (excludes locked sections, headers, and footers). Updates instantly as you edit text. Not an official Turnitin or iThenticate institutional report.
                  </p>
                  <label className="inline-flex items-center gap-2 text-[11px] font-medium text-slate-700 whitespace-nowrap cursor-pointer">
                    <input
                      type="checkbox"
                      checked={excludeQuotesAndRefs}
                      onChange={(e) => setExcludeQuotesAndRefs(e.target.checked)}
                      className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600"
                    />
                    <span>Exclude quotes &amp; bibliography</span>
                  </label>
                </div>

                {/* Per-source breakdown */}
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Overlap by Uploaded Paper
                  </div>
                  <div className="space-y-1.5">
                    {similarityReport.bySource.map((src) => (
                      <div key={src.fileId} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate text-slate-800 font-medium">
                            {src.fileName}
                            {src.isPrimaryCitationSource ? (
                              <span className="text-[10px] text-indigo-700 ml-1.5">(Primary)</span>
                            ) : null}
                          </span>
                          <span className="tabular-nums text-slate-600 shrink-0 font-mono text-[11px]">
                            {src.sharePercent.toFixed(1)}% · {src.matchedUnitCount} unit
                            {src.matchedUnitCount === 1 ? '' : 's'}
                          </span>
                        </div>
                        <progress
                          max={100}
                          value={Math.min(100, src.sharePercent)}
                          aria-label={`Overlap percentage for ${src.fileName}`}
                          className={`block h-1.5 w-full overflow-hidden rounded-full bg-slate-200 [&::-webkit-progress-bar]:bg-slate-200 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-value]:rounded-full ${
                            src.sharePercent >= 15
                              ? '[&::-webkit-progress-value]:bg-red-500 [&::-moz-progress-bar]:bg-red-500'
                              : src.sharePercent >= 5
                              ? '[&::-webkit-progress-value]:bg-amber-500 [&::-moz-progress-bar]:bg-amber-500'
                              : src.sharePercent > 0
                              ? '[&::-webkit-progress-value]:bg-indigo-500 [&::-moz-progress-bar]:bg-indigo-500'
                              : '[&::-webkit-progress-value]:bg-emerald-500 [&::-moz-progress-bar]:bg-emerald-500'
                          }`}
                        />
                      </div>
                    ))}
                  </div>
                </div>

                {/* Flagged units list */}
                {similarityReport.flaggedUnits.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-200">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Units Flagged for Paraphrasing ({similarityReport.flaggedUnits.length})
                    </div>
                    <ul className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-lg max-h-56 overflow-y-auto">
                      {similarityReport.flaggedUnits.map((item) => (
                        <li
                          key={item.unitId}
                          className="p-3 flex items-start justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`font-mono font-bold tabular-nums ${
                                  item.level === 'high' ? 'text-red-700' : 'text-amber-700'
                                }`}
                              >
                                {item.scorePercent.toFixed(1)}% match
                              </span>
                              <span className="text-slate-800 font-medium">
                                {item.sectionTitle} (p.{item.pageNumber})
                              </span>
                              {item.topSourceName && (
                                <span className="text-slate-500 truncate max-w-[220px]">
                                  vs. {item.topSourceName}
                                </span>
                              )}
                            </div>
                            {item.matchedPhrases[0] && (
                              <p className="text-[11px] text-slate-600 italic truncate">
                                Matched phrase: &ldquo;{item.matchedPhrases[0]}&rdquo;
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setViewMode('side-by-side');
                              onJumpToUnit(item.sectionId, item.unitId);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-indigo-800 bg-white border border-indigo-200 rounded-md hover:bg-indigo-50 shrink-0"
                          >
                            <span>Jump</span>
                            <ExternalLink className="w-3 h-3" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Turnitin / Copyleaks External Similarity Report Summary */}
        {onChangeExternalSimilarityReport && (
          <ExternalSimilarityCard
            report={externalSimilarityReport}
            localEstimatePercent={
              similarityReport?.hasReferences ? similarityReport.overallScorePercent : null
            }
            onChangeReport={onChangeExternalSimilarityReport}
          />
        )}

        {/* Citation Cross-Check, Bibliography & Zotero/Mendeley Export */}
        {citationSync && (
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <BookOpen
                  className={`w-4 h-4 shrink-0 ${
                    citationSync.missingInBibliography.length > 0
                      ? 'text-amber-600'
                      : citationSync.totalApprovedCards > 0
                      ? 'text-emerald-600'
                      : 'text-slate-400'
                  }`}
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-900">
                    <span>Citation Sync &amp; Bibliography</span>
                    <span className="font-mono text-[11px] font-medium text-slate-600 tabular-nums">
                      {bibliography.totalCount} ref{bibliography.totalCount === 1 ? '' : 's'} ({bibliography.verifiedCount} DOI verified)
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                    {citationSync.matchedCount}/{citationSync.inTextCitationsFound} in-text citation
                    {citationSync.inTextCitationsFound === 1 ? '' : 's'} matched
                    {citationSync.missingInBibliography.length > 0
                      ? ` · ${citationSync.missingInBibliography.length} missing from bibliography`
                      : ''}
                    {citationSync.uncitedCards.length > 0
                      ? ` · ${citationSync.uncitedCards.length} uncited card${citationSync.uncitedCards.length === 1 ? '' : 's'}`
                      : ''}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {bibliography.totalCount > 0 && onRenumberCitations && (
                  <button
                    type="button"
                    onClick={() => {
                      const res = onRenumberCitations();
                      if (res) {
                        setRenumberNote(
                          res.unitsUpdated > 0
                            ? `Synced ${res.citationsRenumbered} citation${res.citationsRenumbered === 1 ? '' : 's'} across ${res.unitsUpdated} unit${res.unitsUpdated === 1 ? '' : 's'} (${res.style}).`
                            : `Citations & bibliography are already synced (${res.style}).`
                        );
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 whitespace-nowrap"
                    title="Consistently renumber or alphabetize citations across all chapters"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Renumber &amp; Sync</span>
                  </button>
                )}
                {bibliography.totalCount > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        handleDownloadTextFile(
                          buildBibtexExport(evidenceCards),
                          'bib',
                          'application/x-bibtex;charset=utf-8'
                        )
                      }
                      className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                      title="Export verified references for Zotero, Mendeley, or Overleaf"
                    >
                      .bib (BibTeX)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleDownloadTextFile(
                          buildRisExport(evidenceCards),
                          'ris',
                          'application/x-research-info-systems;charset=utf-8'
                        )
                      }
                      className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                      title="Export verified references for Zotero, Mendeley, or EndNote"
                    >
                      .ris (Zotero)
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setCitationOpen((p) => !p)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:text-indigo-900 whitespace-nowrap"
                >
                  <span>{citationOpen ? 'Hide' : 'Inspect'}</span>
                  {citationOpen ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {renumberNote && (
              <div className="px-4 py-2 border-t border-emerald-100 bg-emerald-50/60 text-[11px] text-emerald-900 flex items-center justify-between gap-2">
                <span>{renumberNote}</span>
                <button
                  type="button"
                  onClick={() => setRenumberNote(null)}
                  className="font-medium hover:underline"
                >
                  Dismiss
                </button>
              </div>
            )}

            {citationOpen && (
              <div className="border-t border-slate-200 bg-slate-50/70 p-4 space-y-4">
                {onToggleBibliography && (
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeBibliography}
                      onChange={(e) => onToggleBibliography(e.target.checked)}
                      className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600"
                    />
                    <span>
                      Append formatted <strong>References ({bibliography.styleLabel})</strong> page on exported .docx and A4 PDF
                    </span>
                  </label>
                )}

                {citationSync.missingInBibliography.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-800">
                      Missing from Bibliography ({citationSync.missingInBibliography.length})
                    </div>
                    <ul className="divide-y divide-amber-100 bg-white border border-amber-200 rounded-lg max-h-44 overflow-y-auto">
                      {citationSync.missingInBibliography.map((mc, idx) => (
                        <li
                          key={`${mc.unitId}-${idx}`}
                          className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-semibold text-amber-900">{mc.citation}</span>
                            <span className="text-slate-500"> · {mc.sectionTitle} (p.{mc.pageNumber})</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setViewMode('side-by-side');
                              onJumpToUnit(mc.sectionId, mc.unitId);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-indigo-800 bg-white border border-indigo-200 rounded hover:bg-indigo-50 shrink-0"
                          >
                            <span>Jump</span>
                            <ExternalLink className="w-3 h-3" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {citationSync.uncitedCards.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Approved Cards Not Yet Cited in Body ({citationSync.uncitedCards.length})
                    </div>
                    <ul className="space-y-1 text-xs text-slate-700 bg-white border border-slate-200 rounded-lg p-3 max-h-36 overflow-y-auto">
                      {citationSync.uncitedCards.map((uc) => (
                        <li key={uc.cardId} className="truncate">
                          <span className="font-semibold text-slate-900">{uc.authorYear}:</span> {uc.keyFact}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {bibliography.entries.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Formatted References Preview ({bibliography.styleLabel})
                    </div>
                    <ol className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-2 text-xs text-slate-800 max-h-52 overflow-y-auto list-none">
                      {bibliography.entries.map((entry) => (
                        <li key={entry.cardId} className="pl-5 -indent-5 leading-relaxed">
                          {entry.text}
                        </li>
                      ))}
                    </ol>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    Add or approve verified citations in Step 2 (Research Notes) to auto-build your formatted bibliography and enable BibTeX/RIS export.
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {/* University Format Compliance (Read-Only Audit) */}
        {formatReport && (
          <section
            id="format-compliance-panel"
            className="bg-white border border-slate-200 rounded-xl overflow-hidden"
          >
            <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Ruler
                  className={`w-4 h-4 shrink-0 ${
                    formatReport.mismatchCount > 0 ? 'text-amber-600' : 'text-emerald-600'
                  }`}
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-900">
                    <span>University Format Audit (Read-Only)</span>
                    <span
                      className={`font-mono text-[11px] font-medium tabular-nums ${
                        formatReport.mismatchCount > 0 ? 'text-amber-800' : 'text-emerald-700'
                      }`}
                    >
                      {formatReport.passCount} passed
                      {formatReport.mismatchCount > 0
                        ? ` · ${formatReport.mismatchCount} mismatch${formatReport.mismatchCount === 1 ? '' : 'es'}`
                        : ' · Compliant'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Reports paper size, margins, font, spacing, and alignment mismatches only — your original template styles remain untouched.
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <label htmlFor="format-preset-select" className="sr-only">
                  University format preset
                </label>
                <select
                  id="format-preset-select"
                  value={formatPresetId}
                  onChange={(e) => setFormatPresetId(e.target.value as UniversityFormatPresetId)}
                  className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-md text-xs font-medium text-slate-800"
                >
                  {UNIVERSITY_FORMAT_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setFormatOpen((p) => !p)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:text-indigo-900 whitespace-nowrap"
                >
                  <span>{formatOpen ? 'Hide' : 'Inspect'}</span>
                  {formatOpen ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {formatOpen && (
              <div className="border-t border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
                <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-3">Layout Check</th>
                        <th className="py-2 px-3">Detected in Template</th>
                        <th className="py-2 px-3">Guideline Expected</th>
                        <th className="py-2 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {formatReport.checks.map((chk) => (
                        <tr key={chk.id}>
                          <td className="py-2 px-3 font-medium text-slate-900">
                            <div>{chk.label}</div>
                            <div className="text-[11px] font-normal text-slate-500">{chk.note}</div>
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-700 tabular-nums">
                            {chk.detected}
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-600 tabular-nums">
                            {chk.expected}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap font-medium">
                            {chk.status === 'pass' ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Pass</span>
                              </span>
                            ) : chk.status === 'mismatch' ? (
                              <span className="inline-flex items-center gap-1 text-amber-800">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                <span>Mismatch</span>
                              </span>
                            ) : (
                              <span className="text-slate-500">Inherited</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Bulk Precision Remediation / Status Bar */}
        {precisionSummary && precisionSummary.flaggedCount === 0 && (
          <section className="px-4 py-3 rounded-xl bg-emerald-50/70 border border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" aria-hidden="true" />
              <span>
                <strong>Precision Check:</strong>{' '}
                {precisionSummary.verifiedCount > 0
                  ? `${precisionSummary.verifiedCount} edited paragraph${precisionSummary.verifiedCount === 1 ? '' : 's'} checked · 0 unverified figures or citations flagged.`
                  : '0 flagged paragraphs · edit any paragraph to run live unverified figure and citation checks.'}
              </span>
            </div>
            <span className="text-[11px] text-emerald-800 tabular-nums">
              {precisionSummary.keptOriginalCount} kept original
            </span>
          </section>
        )}

        {precisionSummary && precisionSummary.flaggedCount > 0 && (() => {
          const fc = precisionSummary.flagCountsByKind;
          const summaryParts: string[] = [];
          if (fc.ungrounded_number > 0) {
            summaryParts.push(`${fc.ungrounded_number} unverified figure${fc.ungrounded_number === 1 ? '' : 's'}`);
          }
          if (fc.unverified_citation > 0) {
            summaryParts.push(`${fc.unverified_citation} unverified citation${fc.unverified_citation === 1 ? '' : 's'}`);
          }
          if (fc.length_drift > 0) {
            summaryParts.push(`${fc.length_drift} length drift`);
          }
          if (fc.placeholder > 0) {
            summaryParts.push(`${fc.placeholder} placeholder${fc.placeholder === 1 ? '' : 's'}`);
          }
          if (fc.dropped_entity > 0) {
            summaryParts.push(`${fc.dropped_entity} dropped locked name${fc.dropped_entity === 1 ? '' : 's'}`);
          }
          if (fc.script_lost > 0) {
            summaryParts.push(`${fc.script_lost} script alert${fc.script_lost === 1 ? '' : 's'}`);
          }
          return (
          <section className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs text-amber-950">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <div className="space-y-0.5">
                <div className="font-semibold text-amber-900">
                  {precisionSummary.flaggedCount} paragraph{precisionSummary.flaggedCount === 1 ? '' : 's'} flagged by Precision Check
                </div>
                <div className="text-[11px] text-amber-900/90 tabular-nums">
                  {summaryParts.length > 0
                    ? `${summaryParts.join(' · ')} · Review or fix flagged items in bulk below.`
                    : 'Review or fix flagged items in bulk below.'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {precisionSummary.flagCountsByKind.ungrounded_number > 0 && onReplaceAllUngroundedNumbers && (
                <button
                  type="button"
                  onClick={onReplaceAllUngroundedNumbers}
                  disabled={isBulkRewritingFlagged}
                  className="px-3 py-1.5 text-xs font-medium text-amber-950 bg-white border border-amber-300 rounded-lg hover:bg-amber-100/60 disabled:opacity-60 whitespace-nowrap"
                >
                  Replace Unverified Figures
                </button>
              )}
              {onKeepAllFlaggedOriginal && (
                <button
                  type="button"
                  onClick={onKeepAllFlaggedOriginal}
                  disabled={isBulkRewritingFlagged}
                  className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
                >
                  Keep All Flagged Original
                </button>
              )}
              {onBulkRewriteFlaggedUnits && (
                <button
                  type="button"
                  onClick={onBulkRewriteFlaggedUnits}
                  disabled={isBulkRewritingFlagged}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 disabled:opacity-60 whitespace-nowrap"
                >
                  {isBulkRewritingFlagged ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>{isBulkRewritingFlagged ? 'Rewriting Flagged…' : 'Rewrite All Flagged'}</span>
                </button>
              )}
            </div>
          </section>
          );
        })()}

        {/* View Mode Switcher + Triage Filter + Quick Section Rewrite Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'side-by-side', label: 'Side-by-Side Editor' },
                  { id: 'diff', label: 'Annotated Diff' },
                  { id: 'a4-preview', label: 'A4 Print Preview' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewMode(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ts-transition ${
                    viewMode === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {viewMode !== 'a4-preview' && (
              <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg" role="group" aria-label="Filter units by status">
                <button
                  type="button"
                  onClick={() => setUnitFilter('all')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ts-transition ${
                    unitFilter === 'all'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All ({activeUnits.length})
                </button>
                {precisionSummary && (
                  <button
                    type="button"
                    onClick={() => setUnitFilter('flagged')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap tabular-nums ts-transition ${
                      unitFilter === 'flagged'
                        ? 'bg-amber-50 text-amber-900 shadow-sm border border-amber-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Flagged ({precisionSummary.flaggedCount})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setUnitFilter('editable')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap tabular-nums ts-transition ${
                    unitFilter === 'editable'
                      ? 'bg-white text-emerald-800 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Editable ({activeUnits.filter((u) => isUnitEditable(u, activeSection, editPolicy)).length})
                </button>
                <button
                  type="button"
                  onClick={() => setUnitFilter('locked')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap tabular-nums ts-transition ${
                    unitFilter === 'locked'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Locked ({activeUnits.filter((u) => !isUnitEditable(u, activeSection, editPolicy)).length})
                </button>
              </div>
            )}
          </div>

          {activeSection && viewMode !== 'a4-preview' && (
            <div className="flex flex-wrap items-center gap-2">
              {onBulkUnitLockInSection && (
                <div className="inline-flex flex-wrap items-center gap-1 mr-1">
                  <button
                    type="button"
                    onClick={() => onBulkUnitLockInSection(activeSection.id, 'lock_headings')}
                    className="px-2 py-1.5 text-[11px] font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap"
                  >
                    Lock Headings
                  </button>
                  <button
                    type="button"
                    onClick={() => onBulkUnitLockInSection(activeSection.id, 'lock_table_cells')}
                    className="px-2 py-1.5 text-[11px] font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap"
                  >
                    Lock Tables
                  </button>
                  <button
                    type="button"
                    onClick={() => onBulkUnitLockInSection(activeSection.id, 'lock_all')}
                    className="px-2 py-1.5 text-[11px] font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap"
                  >
                    Lock Section
                  </button>
                  <button
                    type="button"
                    onClick={() => onBulkUnitLockInSection(activeSection.id, 'unlock_all')}
                    className="px-2 py-1.5 text-[11px] font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 whitespace-nowrap"
                  >
                    Unlock Section
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={openFlowchartEditor}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
              >
                <GitBranch className="w-3.5 h-3.5" />
                <span>{activeSection.chartSpec ? 'Edit Local Flowchart' : 'Add Local Flowchart'}</span>
              </button>
              <button
                type="button"
                onClick={() => onRunSectionWithMode(activeSection.id, 'shorten')}
                disabled={activeSection.status === 'processing' || Boolean(activeSection.keepOriginalUnchanged)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap disabled:opacity-60"
              >
                Shorten
              </button>
              <button
                type="button"
                onClick={() => onRunSectionWithMode(activeSection.id, 'more_formal')}
                disabled={activeSection.status === 'processing' || Boolean(activeSection.keepOriginalUnchanged)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap disabled:opacity-60"
              >
                More Formal
              </button>
              <button
                type="button"
                onClick={() => onRunSectionWithMode(activeSection.id, 'rewrite')}
                disabled={activeSection.status === 'processing' || Boolean(activeSection.keepOriginalUnchanged)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 whitespace-nowrap disabled:opacity-60"
              >
                {activeSection.status === 'processing' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Regenerate</span>
              </button>
            </div>
          )}
        </div>

        {viewMode === 'a4-preview' ? (
          <div className="bg-slate-200/70 rounded-xl p-6 overflow-x-auto">
            {renderA4Pages()}
            {renderBibliographyPage()}
            {renderDisclosurePage()}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Section Sidebar */}
            <aside className="lg:col-span-3 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 text-xs font-semibold text-slate-600">
                Sections ({template.sections.length})
              </div>
              <ul className="divide-y divide-slate-100 max-h-[680px] overflow-y-auto">
                {template.sections.map((sec) => {
                  const selected = activeSection?.id === sec.id;
                  const secPrec = precisionSummary?.bySection[sec.id];
                  return (
                    <li key={sec.id}>
                      <button
                        type="button"
                        onClick={() => onSelectSection(sec.id)}
                        className={`w-full text-left px-4 py-3 ts-transition ${
                          selected ? 'bg-indigo-50 text-indigo-900' : 'hover:bg-slate-50 text-slate-800'
                        }`}
                      >
                        <div className="text-xs font-semibold line-clamp-2">{sec.title}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums flex flex-wrap items-center gap-x-1.5">
                          <span>
                            p.{sec.pageStart} · {sec.status}
                          </span>
                          {secPrec && secPrec.flagged > 0 && (
                            <span className="text-amber-800 font-semibold">
                              · {secPrec.flagged} flagged
                            </span>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </aside>

            {/* Editor / Diff Panel */}
            <div className="lg:col-span-9 space-y-4">
              {flowchartOpen && activeSection && (
                <div className="bg-white border border-indigo-200 rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Local Study Flowchart (Zero API Calls)
                      </h3>
                      <p className="text-xs text-slate-500">
                        Edit labels manually or derive them straight from &ldquo;{activeSection.title}&rdquo;. Renders as crisp SVG in preview and embeds into rebuilt .docx exports.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleAutoFillFlowSteps}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      <span>Auto-fill from section text</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={draftFlowTitle}
                      onChange={(e) => setDraftFlowTitle(e.target.value)}
                      placeholder="Flowchart title"
                      aria-label="Flowchart title"
                      className="px-3 py-2 text-xs text-slate-900 bg-white border border-slate-300 rounded-md"
                    />
                    <input
                      type="text"
                      value={draftFlowSubtitle}
                      onChange={(e) => setDraftFlowSubtitle(e.target.value)}
                      placeholder="Subtitle"
                      aria-label="Flowchart subtitle"
                      className="px-3 py-2 text-xs text-slate-900 bg-white border border-slate-300 rounded-md"
                    />
                  </div>

                  <div className="space-y-2">
                    {draftFlowSteps.map((step, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <span className="text-xs font-mono text-slate-500 w-12 shrink-0">
                          Step {idx + 1}
                        </span>
                        <input
                          type="text"
                          value={step.label}
                          onChange={(e) =>
                            setDraftFlowSteps((prev) =>
                              prev.map((it, i) => (i === idx ? { ...it, label: e.target.value } : it))
                            )
                          }
                          placeholder="Short label"
                          aria-label={`Step ${idx + 1} label`}
                          className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                        />
                        <input
                          type="text"
                          value={step.note}
                          onChange={(e) =>
                            setDraftFlowSteps((prev) =>
                              prev.map((it, i) => (i === idx ? { ...it, note: e.target.value } : it))
                            )
                          }
                          placeholder="Optional note"
                          aria-label={`Step ${idx + 1} note`}
                          className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setDraftFlowSteps((prev) => prev.filter((_, i) => i !== idx))
                          }
                          disabled={draftFlowSteps.length <= 2}
                          aria-label={`Remove step ${idx + 1}`}
                          className="p-1.5 text-slate-500 hover:text-red-700 disabled:opacity-40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() =>
                        setDraftFlowSteps((prev) =>
                          prev.length < 6 ? [...prev, { label: `Stage ${prev.length + 1}`, note: '' }] : prev
                        )
                      }
                      disabled={draftFlowSteps.length >= 6}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Step</span>
                    </button>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setFlowchartOpen(false)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveFlowchart}
                        className="px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-700 rounded-md hover:bg-indigo-800"
                      >
                        Attach Flowchart
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {activeSection?.chartSpec && (
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800">Attached Local SVG Flowchart / Chart</span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={openFlowchartEditor}
                        className="text-xs font-medium text-slate-700 hover:underline"
                      >
                        Edit Labels
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadSvg(activeSection.chartSpec!)}
                        className="text-xs font-medium text-indigo-700 hover:underline"
                      >
                        Download SVG
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateSectionChartSpec(activeSection.id, undefined)}
                        className="text-xs font-medium text-red-700 hover:underline"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                  <SvgChartPreview spec={activeSection.chartSpec} />
                </div>
              )}

              {unitActionError && (
                <div
                  role="alert"
                  className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2 flex items-center justify-between gap-2"
                >
                  <span>{unitActionError}</span>
                  <button
                    type="button"
                    onClick={() => setUnitActionError(null)}
                    className="font-medium hover:underline shrink-0"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {viewMode === 'diff' && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2">
                  <span className="font-semibold text-slate-700">Annotated Diff Legend:</span>
                  <span className="inline-flex items-center gap-1">
                    <span className="px-1 rounded bg-red-100 text-red-900 line-through">removed</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="px-1 rounded bg-emerald-100 text-emerald-900">added</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="px-1 rounded bg-indigo-100 text-indigo-900 font-medium">Locked Entity</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="px-1 rounded bg-slate-200/80 text-slate-900">Grounded Figure/Date</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="px-1 rounded bg-sky-100 text-sky-900">Verified Citation</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="px-1 rounded bg-amber-200 text-amber-950 font-semibold underline decoration-amber-600">Unverified Figure</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="px-1 rounded bg-red-200 text-red-950 font-semibold underline decoration-red-600">Unverified Citation</span>
                  </span>
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                {visibleUnits.length === 0 ? (
                  <div className="p-8 text-center space-y-3">
                    <p className="text-sm text-slate-600">
                      {unitFilter === 'flagged'
                        ? 'No flagged paragraphs in this section.'
                        : unitFilter === 'editable'
                        ? 'No editable paragraphs in this section.'
                        : 'No locked paragraphs in this section.'}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {precisionSummary && precisionSummary.flaggedUnitIds.length > 0 && (
                        <button
                          type="button"
                          onClick={handleJumpToFirstFlagged}
                          className="px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100"
                        >
                          Jump to Flagged Unit ({precisionSummary.flaggedCount})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setUnitFilter('all')}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                      >
                        Show All Units
                      </button>
                    </div>
                  </div>
                ) : (
                  visibleUnits.map((unit) => {
                  const nextText =
                    typeof rewrittenTexts[unit.id] === 'string'
                      ? rewrittenTexts[unit.id]
                      : unit.text;
                  const changed = nextText !== unit.text;
                  const origWords = unit.wordCount;
                  const newWords = countWords(nextText);
                  const focused = focusedUnitId === unit.id;
                  const unitSim = similarityReport?.hasReferences
                    ? similarityReport.unitResults[unit.id]
                    : undefined;
                  const unitPrecision = precisionSummary?.byUnit[unit.id];
                  const isFlagged = unitPrecision?.status === 'flagged';
                  const lockReason = getUnitLockReason(unit, activeSection, editPolicy);
                  const isUnitLocked = lockReason !== null;
                  const lockReasonLabel =
                    lockReason === 'unit_locked'
                      ? 'Locked'
                      : lockReason === 'section_locked' || lockReason === 'section_sensitive_locked'
                      ? 'Section Locked'
                      : lockReason === 'kind_disabled'
                      ? 'Type Protected'
                      : lockReason === 'frozen_phrase'
                      ? 'Frozen Phrase'
                      : null;

                  return (
                    <div
                      key={unit.id}
                      id={`editor-unit-${unit.id}`}
                      className={`p-5 space-y-2.5 ${focused ? 'bg-amber-50/70' : ''}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                        <div className="tabular-nums flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span>
                            <span className="font-mono text-slate-700">{unit.id}</span> ·{' '}
                            {unit.kind.replace(/_/g, ' ')} · p.{unit.pageNumber}
                            {unit.scriptHint ? ` · ${unit.scriptHint}` : ''}
                          </span>
                          {unitPrecision?.status === 'verified' && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Verified</span>
                            </span>
                          )}
                          {unitPrecision?.status === 'kept_original' && (
                            <span className="text-slate-600 font-medium">Kept original</span>
                          )}
                          {isFlagged && (
                            <span className="inline-flex items-center gap-1 text-amber-800 font-semibold">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span>{unitPrecision.flags.length} flag{unitPrecision.flags.length === 1 ? '' : 's'}</span>
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-3 tabular-nums">
                          {unitSim && unitSim.scorePercent > 0 && (
                            <span
                              className={`font-mono font-semibold ${
                                unitSim.level === 'high'
                                  ? 'text-red-700'
                                  : unitSim.level === 'moderate'
                                  ? 'text-amber-700'
                                  : 'text-slate-600'
                              }`}
                              title={
                                unitSim.topSourceName
                                  ? `Estimated overlap vs. ${unitSim.topSourceName}`
                                  : 'Estimated overlap vs. uploaded papers'
                              }
                            >
                              {unitSim.scorePercent.toFixed(1)}% match
                            </span>
                          )}
                          <span className="font-mono">
                            {origWords} → {newWords} words
                            {unitPrecision && unitPrecision.status !== 'kept_original' && origWords >= 8
                              ? ` (${unitPrecision.driftPercent > 0 ? '+' : ''}${unitPrecision.driftPercent}%)`
                              : ''}
                          </span>
                          {lockReasonLabel && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-700">
                              <Lock className="w-3 h-3 text-slate-500" aria-hidden="true" />
                              <span>{lockReasonLabel}</span>
                            </span>
                          )}
                          {onToggleUnitLock && (
                            <button
                              type="button"
                              onClick={() => onToggleUnitLock(unit.id, !unit.locked)}
                              aria-label={unit.locked ? `Unlock ${unit.id}` : `Lock ${unit.id}`}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium ts-transition ${
                                unit.locked
                                  ? 'bg-slate-800 text-white border-slate-800 hover:bg-slate-700'
                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                              }`}
                            >
                              {unit.locked ? (
                                <>
                                  <Unlock className="w-3 h-3" aria-hidden="true" />
                                  <span>Unlock</span>
                                </>
                              ) : (
                                <>
                                  <Lock className="w-3 h-3" aria-hidden="true" />
                                  <span>Lock</span>
                                </>
                              )}
                            </button>
                          )}
                          {changed && !isUnitLocked && (
                            <button
                              type="button"
                              onClick={() => onResetUnit(unit.id)}
                              className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Keep Original</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {isFlagged && unitPrecision && (
                        <div className="bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5 space-y-2">
                          <div className="space-y-1">
                            {unitPrecision.flags.map((flag, fIdx) => (
                              <div key={fIdx} className="text-[11px] text-amber-950 flex flex-wrap items-baseline gap-x-2">
                                <span className="font-semibold text-amber-900">{flag.label}:</span>
                                <span>{flag.detail}</span>
                              </div>
                            ))}
                          </div>
                          {!isUnitLocked && (
                            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-amber-200/70">
                              <button
                                type="button"
                                onClick={() => onResetUnit(unit.id)}
                                className="px-2.5 py-1 text-[11px] font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-50"
                              >
                                Keep Original
                              </button>
                              <button
                                type="button"
                                onClick={() => onEditUnitText(unit.id, '[Insert your verified data]')}
                                className="px-2.5 py-1 text-[11px] font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-50"
                              >
                                Mark Placeholder
                              </button>
                              {onUseRealDataForSection && activeSection && (
                                <button
                                  type="button"
                                  onClick={() => onUseRealDataForSection(activeSection.id)}
                                  className="px-2.5 py-1 text-[11px] font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-50"
                                >
                                  Use My Real Data
                                </button>
                              )}
                              {onRewriteSingleUnit && (
                                <button
                                  type="button"
                                  disabled={rewritingUnitId === unit.id}
                                  onClick={() => handleRewriteUnitClick(unit.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-indigo-700 rounded hover:bg-indigo-800 disabled:opacity-60"
                                >
                                  {rewritingUnitId === unit.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <RefreshCw className="w-3 h-3" />
                                  )}
                                  <span>{rewritingUnitId === unit.id ? 'Rewriting…' : 'Rewrite Again'}</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {viewMode === 'side-by-side' ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                            {unit.text}
                          </div>
                          <textarea
                            value={nextText}
                            onChange={(e) => onEditUnitText(unit.id, e.target.value)}
                            disabled={isUnitLocked}
                            aria-label={`Edited text for ${unit.id}`}
                            rows={Math.max(2, Math.min(10, Math.ceil(nextText.length / 72)))}
                            className="w-full p-3 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-600/25 focus:border-indigo-600 disabled:bg-slate-100 resize-y"
                          />
                        </div>
                      ) : (
                        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-sm leading-relaxed whitespace-pre-wrap">
                          {computeWordDiff(unit.text, nextText).map((tok, idx) => {
                            const baseCls =
                              tok.type === 'remove'
                                ? 'bg-red-100 text-red-900 line-through'
                                : tok.type === 'add'
                                ? 'bg-emerald-100 text-emerald-900'
                                : 'text-slate-800';
                            if (tok.type === 'remove' || !unitPrecision) {
                              return (
                                <span key={idx} className={baseCls}>
                                  {tok.value}
                                </span>
                              );
                            }
                            const segs = annotateDiffText(tok.value, {
                              lockedEntities: lockedEntityValues,
                              ungroundedNumbers: unitPrecision.ungroundedNumbers,
                              groundedNumbers: unitPrecision.groundedNumbers,
                              unverifiedCitations: unitPrecision.unverifiedCitations,
                              verifiedCitations: unitPrecision.verifiedCitations,
                            });
                            return (
                              <span key={idx} className={baseCls}>
                                {segs.map((seg, sIdx) =>
                                  seg.kind === 'plain' ? (
                                    <React.Fragment key={sIdx}>{seg.value}</React.Fragment>
                                  ) : (
                                    <span
                                      key={sIdx}
                                      title={annotatedSegmentTitle(seg.kind)}
                                      className={annotatedSegmentClass(seg.kind)}
                                    >
                                      {seg.value}
                                    </span>
                                  )
                                )}
                              </span>
                            );
                          })}
                        </div>
                      )}

                      {unitSim &&
                        (unitSim.level === 'moderate' || unitSim.level === 'high') &&
                        unitSim.matchedPhrases.length > 0 && (
                          <div className="text-[11px] text-amber-950 bg-amber-50 border border-amber-200 rounded-md px-3 py-2 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold">
                                Overlapping phrasing detected ({unitSim.topSourceName}):
                              </span>
                              {onParaphraseUnit && !isUnitLocked && (
                                <button
                                  type="button"
                                  disabled={paraphrasingUnitId === unit.id}
                                  onClick={() => handleParaphraseClick(unit.id, unitSim.matchedPhrases)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-indigo-700 rounded hover:bg-indigo-800 disabled:opacity-60 whitespace-nowrap"
                                >
                                  {paraphrasingUnitId === unit.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Wand2 className="w-3 h-3" />
                                  )}
                                  <span>
                                    {paraphrasingUnitId === unit.id ? 'Paraphrasing…' : 'Paraphrase Unit'}
                                  </span>
                                </button>
                              )}
                            </div>
                            <div className="text-xs leading-relaxed bg-white/80 border border-amber-200/70 rounded px-2.5 py-1.5 text-slate-800 whitespace-pre-wrap">
                              {getMatchedHighlightSegments(nextText, unitSim.matchedPhrases).map(
                                (seg, idx) =>
                                  seg.matched ? (
                                    <mark
                                      key={idx}
                                      className="bg-amber-200/90 text-slate-950 rounded px-0.5"
                                    >
                                      {seg.text}
                                    </mark>
                                  ) : (
                                    <React.Fragment key={idx}>{seg.text}</React.Fragment>
                                  )
                              )}
                            </div>
                            {paraphraseError && paraphrasingUnitId === null && (
                              <div className="text-red-700 font-medium">{paraphraseError}</div>
                            )}
                          </div>
                        )}
                    </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Pre-Export Academic Integrity Readiness Checklist Modal */}
      {exportChecklistOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Pre-Export Readiness Checklist"
          onClick={(e) => {
            if (e.target === e.currentTarget) setExportChecklistOpen(false);
          }}
        >
          <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Pre-Export Readiness Checklist
                </h2>
                <p className="text-xs text-slate-500">
                  Confirm integrity &amp; formatting checks before downloading your .docx
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExportChecklistOpen(false)}
                aria-label="Close checklist"
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden text-xs">
                {[
                  {
                    ok: (audit?.leakages.length ?? 0) === 0,
                    label: 'Old-topic terminology purged',
                    detail: `${audit?.leakages.length ?? 0} remaining`,
                    onJump:
                      audit && audit.leakages.length > 0
                        ? () => {
                            const first = audit.leakages[0];
                            setExportChecklistOpen(false);
                            setViewMode('side-by-side');
                            onJumpToUnit(first.sectionId, first.unitId);
                          }
                        : undefined,
                  },
                  {
                    ok: (audit?.unlockedSensitiveSections.length ?? 0) === 0,
                    label: 'Ethics / primary-data sections protected',
                    detail:
                      (audit?.unlockedSensitiveSections.length ?? 0) === 0
                        ? 'All locked'
                        : `${audit?.unlockedSensitiveSections.length} unlocked`,
                  },
                  {
                    ok: audit ? audit.lockedVisualsIntact === audit.lockedVisualsTotal : true,
                    label: 'Locked names, logos & seals intact',
                    detail: audit ? `${audit.lockedVisualsIntact}/${audit.lockedVisualsTotal}` : '—',
                  },
                  {
                    ok: (citationSync?.missingInBibliography.length ?? 0) === 0,
                    label: 'In-text citations & DOI bibliography',
                    detail: citationSync
                      ? citationSync.missingInBibliography.length > 0
                        ? `${citationSync.missingInBibliography.length} missing`
                        : `${bibliography.verifiedCount}/${bibliography.totalCount} verified`
                      : '—',
                  },
                  {
                    ok: !similarityReport?.hasReferences || similarityReport.flaggedUnitsCount === 0,
                    label: 'Estimated source similarity (5-word)',
                    detail: similarityReport?.hasReferences
                      ? `${similarityReport.overallScorePercent.toFixed(1)}% (${similarityReport.flaggedUnitsCount} flagged)`
                      : 'No papers uploaded',
                  },
                  ...(externalSimilarityReport
                    ? [
                        {
                          ok: externalSimilarityReport.overallSimilarityPercent < 15,
                          label: `External report (${externalSimilarityReport.provider === 'copyleaks' ? 'Copyleaks' : 'Turnitin'})`,
                          detail: `${externalSimilarityReport.overallSimilarityPercent.toFixed(1)}%${
                            externalSimilarityReport.reportDate
                              ? ` · ${externalSimilarityReport.reportDate}`
                              : ''
                          }`,
                        },
                      ]
                    : []),
                  {
                    ok: (precisionSummary?.flaggedCount ?? 0) === 0,
                    label: 'Paragraph precision checks (figures, citations, drift)',
                    detail: precisionSummary
                      ? precisionSummary.flaggedCount === 0
                        ? `${precisionSummary.verifiedCount} verified`
                        : `${precisionSummary.flaggedCount} flagged`
                      : '—',
                    onJump:
                      precisionSummary && precisionSummary.flaggedCount > 0
                        ? () => {
                            setExportChecklistOpen(false);
                            handleJumpToFirstFlagged();
                          }
                        : undefined,
                  },
                  ...(formatReport
                    ? [
                        {
                          ok: formatReport.mismatchCount === 0,
                          label: `University format (${formatReport.presetName})`,
                          detail:
                            formatReport.mismatchCount === 0
                              ? `${formatReport.passCount} passed · audit only`
                              : `${formatReport.mismatchCount} mismatch${formatReport.mismatchCount === 1 ? '' : 'es'} · audit only`,
                          onJump:
                            formatReport.mismatchCount > 0
                              ? () => {
                                  setExportChecklistOpen(false);
                                  setFormatOpen(true);
                                  setTimeout(() => {
                                    document
                                      .getElementById('format-compliance-panel')
                                      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                  }, 80);
                                }
                              : undefined,
                        },
                      ]
                    : []),
                  {
                    ok: (audit?.studentActionItemsCount ?? 0) === 0,
                    label: 'Placeholders requiring author data',
                    detail: `${audit?.studentActionItemsCount ?? 0} left`,
                  },
                ].map((row: { ok: boolean; label: string; detail: string; onJump?: () => void }, idx) => (
                  <li key={idx} className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white">
                    <div className="flex items-center gap-2 min-w-0">
                      {row.ok ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      )}
                      <span className="text-slate-800 font-medium truncate">{row.label}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {row.onJump && (
                        <button
                          type="button"
                          onClick={row.onJump}
                          className="text-[11px] font-medium text-indigo-700 hover:underline whitespace-nowrap"
                        >
                          Review
                        </button>
                      )}
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          row.ok ? 'text-emerald-700' : 'text-amber-800 font-semibold'
                        }`}
                      >
                        {row.detail}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="space-y-2 text-xs text-slate-700">
                {onToggleBibliography && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeBibliography}
                      onChange={(e) => onToggleBibliography(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600"
                    />
                    <span>Include formatted References ({bibliography.totalCount} entries)</span>
                  </label>
                )}
                {onToggleAiDisclosure && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeAiDisclosure}
                      onChange={(e) => onToggleAiDisclosure(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600"
                    />
                    <span>Include AI Assistance &amp; Academic Integrity Disclosure Appendix</span>
                  </label>
                )}
              </div>

              {bibliography.totalCount > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-[11px] text-slate-500">Also grab citations:</span>
                  <button
                    type="button"
                    onClick={() =>
                      handleDownloadTextFile(
                        buildBibtexExport(evidenceCards),
                        'bib',
                        'application/x-bibtex;charset=utf-8'
                      )
                    }
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                  >
                    Download .bib
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleDownloadTextFile(
                        buildRisExport(evidenceCards),
                        'ris',
                        'application/x-research-info-systems;charset=utf-8'
                      )
                    }
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                  >
                    Download .ris
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const html = buildSupervisorReviewHtml({
                        template,
                        topic,
                        manifest,
                        evidenceCards,
                        rewrittenTexts,
                        audit,
                        similarity: similarityReport,
                        externalSimilarityReport,
                        citationSync,
                        bibliography,
                        includeAiDisclosure,
                      });
                      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `${sanitizeCsvOrFilename(topic.title.slice(0, 48) || template.fileName.replace(/\.[^.]+$/, ''))}_SupervisorReview.html`;
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(url), 1000);
                    }}
                    className="px-2.5 py-1 text-[11px] font-medium text-indigo-800 bg-indigo-50 rounded hover:bg-indigo-100"
                  >
                    Supervisor Diff (.html)
                  </button>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setExportChecklistOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Keep Reviewing
              </button>
              <button
                type="button"
                disabled={isExportingDocx}
                onClick={async () => {
                  setExportChecklistOpen(false);
                  await onDownloadDocx();
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Confirm &amp; Download .docx</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dedicated A4 Print Container — visible only when printing */}
      <div className="print-only">
        {renderA4Pages()}
        {renderBibliographyPage()}
        {renderDisclosurePage()}
      </div>
    </>
  );
};
