import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookMarked,
  Check,
  CheckCircle2,
  Database,
  ExternalLink,
  Globe,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { EvidenceCard, GroundingContext, ReferenceFile, TopicConfig } from '../types/workspace';
import { chunkReferenceFiles } from '../lib/audit';
import {
  lookupCitationsApi,
  verifyEvidenceCardsApi,
  type CitationLookupResult,
} from '../lib/apiClient';

interface StepGroundingProps {
  topic: TopicConfig;
  references: ReferenceFile[];
  enableSearchGrounding: boolean;
  onToggleSearchGrounding: (enabled: boolean) => void;
  grounding: GroundingContext | null;
  isBuilding: boolean;
  isSearchingMore: boolean;
  errorMessage: string | null;
  searchNotice?: string | null;
  onBuildGrounding: () => Promise<void>;
  onSearchMoreSources: () => Promise<void>;
  onUpdateEvidenceCards: (cards: EvidenceCard[]) => void;
  onNext: () => void;
}

const SOURCE_BADGE: Record<EvidenceCard['sourceType'], { label: string; cls: string }> = {
  uploaded_paper: { label: 'Uploaded paper', cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  web_search: { label: 'Web search', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  guideline: { label: 'Guideline', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  pubmed: { label: 'PubMed', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  crossref: { label: 'Crossref', cls: 'bg-violet-50 text-violet-800 border-violet-200' },
};

export const StepGrounding: React.FC<StepGroundingProps> = ({
  topic,
  references,
  enableSearchGrounding,
  onToggleSearchGrounding,
  grounding,
  isBuilding,
  isSearchingMore,
  errorMessage,
  searchNotice,
  onBuildGrounding,
  onSearchMoreSources,
  onUpdateEvidenceCards,
  onNext,
}) => {
  const chunks = chunkReferenceFiles(references, 900, 120);
  const cards = grounding?.evidenceCards ?? [];
  const includedCount = cards.filter((c) => c.included).length;
  const verifiedDoiCount = cards.filter(
    (c) =>
      c.included &&
      (c.verificationStatus === 'pubmed_verified' || c.verificationStatus === 'crossref_verified')
  ).length;
  const mismatchCount = cards.filter((c) => c.verificationStatus === 'mismatch').length;

  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftCard, setDraftCard] = useState<Partial<EvidenceCard>>({});
  const [showAddForm, setShowAddForm] = useState(false);
  const [showDbLookup, setShowDbLookup] = useState(false);
  const [dbQuery, setDbQuery] = useState(topic.title || '');
  const [dbResults, setDbResults] = useState<CitationLookupResult[]>([]);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [isVerifyingAll, setIsVerifyingAll] = useState(false);
  const [verifyingCardId, setVerifyingCardId] = useState<string | null>(null);
  const [citationNotice, setCitationNotice] = useState<string | null>(null);
  const [newCard, setNewCard] = useState({
    keyFact: '',
    sampleOrStat: '',
    authorYear: '',
    journalOrSource: '',
    doi: '',
    pmid: '',
    url: '',
  });

  const handleToggleInclude = (id: string) => {
    onUpdateEvidenceCards(
      cards.map((c) => (c.id === id ? { ...c, included: !c.included } : c))
    );
  };

  const handleDeleteCard = (id: string) => {
    onUpdateEvidenceCards(cards.filter((c) => c.id !== id));
  };

  const startEdit = (card: EvidenceCard) => {
    setEditingId(card.id);
    setDraftCard({ ...card });
  };

  const saveEdit = () => {
    if (!editingId) return;
    onUpdateEvidenceCards(
      cards.map((c) =>
        c.id === editingId
          ? {
              ...c,
              keyFact: (draftCard.keyFact ?? c.keyFact).trim(),
              sampleOrStat: draftCard.sampleOrStat?.trim() || undefined,
              authorYear: (draftCard.authorYear ?? c.authorYear).trim(),
              journalOrSource: (draftCard.journalOrSource ?? c.journalOrSource).trim(),
              doi: draftCard.doi?.trim() || undefined,
              pmid: draftCard.pmid?.trim() || undefined,
              url: draftCard.url?.trim() || undefined,
              citationText:
                draftCard.citationText?.trim() ||
                `${(draftCard.authorYear ?? c.authorYear).trim()}. ${(draftCard.journalOrSource ?? c.journalOrSource).trim()}.`,
            }
          : c
      )
    );
    setEditingId(null);
    setDraftCard({});
  };

  const handleAddManualSource = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCard.keyFact.trim() || !newCard.authorYear.trim()) return;
    const cleanDoi = newCard.doi.trim() || undefined;
    const cleanPmid = newCard.pmid.trim() || undefined;
    const resolvedUrl =
      newCard.url.trim() && /^https?:\/\//i.test(newCard.url.trim())
        ? newCard.url.trim()
        : cleanDoi
        ? `https://doi.org/${cleanDoi}`
        : cleanPmid
        ? `https://pubmed.ncbi.nlm.nih.gov/${cleanPmid}/`
        : undefined;
    const item: EvidenceCard = {
      id: `ev-manual-${Date.now()}`,
      keyFact: newCard.keyFact.trim(),
      sampleOrStat: newCard.sampleOrStat.trim() || undefined,
      authorYear: newCard.authorYear.trim(),
      journalOrSource: newCard.journalOrSource.trim() || 'Author-provided source',
      citationText: `${newCard.authorYear.trim()}. ${newCard.journalOrSource.trim() || newCard.keyFact.trim()}.`,
      doi: cleanDoi,
      pmid: cleanPmid,
      url: resolvedUrl,
      sourceType: 'uploaded_paper',
      included: true,
      verified: false,
      verificationStatus: 'unverified',
    };
    onUpdateEvidenceCards([item, ...cards]);
    setNewCard({ keyFact: '', sampleOrStat: '', authorYear: '', journalOrSource: '', doi: '', pmid: '', url: '' });
    setShowAddForm(false);
  };

  const handleVerifyCards = async (targetCards: EvidenceCard[], singleId?: string) => {
    if (targetCards.length === 0) return;
    setCitationNotice(null);
    if (singleId) setVerifyingCardId(singleId);
    else setIsVerifyingAll(true);

    try {
      const batch = targetCards.slice(0, 20);
      const { verifications } = await verifyEvidenceCardsApi(batch, topic.citationStyle);
      const byId = new Map(verifications.map((v) => [v.id, v]));
      let confirmed = 0;
      let mismatches = 0;

      const updated = cards.map((card) => {
        const v = byId.get(card.id);
        if (!v) return card;
        if (v.status === 'pubmed_verified' || v.status === 'crossref_verified') confirmed += 1;
        if (v.status === 'mismatch') mismatches += 1;
        return {
          ...card,
          doi: v.doi ?? card.doi,
          pmid: v.pmid ?? card.pmid,
          url: v.url ?? card.url,
          authorYear: v.authorYear ?? card.authorYear,
          journalOrSource: v.journalOrSource ?? card.journalOrSource,
          citationText: v.citationText ?? card.citationText,
          verified: v.status === 'pubmed_verified' || v.status === 'crossref_verified',
          verificationStatus: v.status,
          verificationSource: v.source,
          verificationNote: v.note,
          verifiedAt: v.verifiedAt,
        };
      });

      onUpdateEvidenceCards(updated);
      setCitationNotice(
        `Checked ${batch.length} citation(s) against PubMed & Crossref: ${confirmed} verified${
          mismatches > 0 ? `, ${mismatches} mismatch(es) flagged` : ''
        }.`
      );
    } catch (err) {
      setCitationNotice(
        err instanceof Error ? err.message : 'Unable to reach PubMed or Crossref right now.'
      );
    } finally {
      setIsVerifyingAll(false);
      setVerifyingCardId(null);
    }
  };

  const handleDbLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = dbQuery.trim();
    if (q.length < 3) return;
    setIsLookingUp(true);
    setCitationNotice(null);
    try {
      const { results } = await lookupCitationsApi(q, topic.citationStyle, 6);
      setDbResults(results);
      if (results.length === 0) {
        setCitationNotice('No matching PubMed or Crossref records found. Try broader keywords, a DOI, or a PMID.');
      }
    } catch (err) {
      setCitationNotice(
        err instanceof Error ? err.message : 'Live PubMed/Crossref lookup failed.'
      );
    } finally {
      setIsLookingUp(false);
    }
  };

  const handleAddVerifiedLookup = (item: CitationLookupResult) => {
    const newItem: EvidenceCard = {
      id: `ev-${item.source}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      keyFact: item.title,
      authorYear: item.authorYear,
      journalOrSource: item.journal,
      citationText: item.citationText,
      doi: item.doi,
      pmid: item.pmid,
      url: item.url,
      sourceType: item.source,
      included: true,
      verified: true,
      verificationStatus: item.source === 'pubmed' ? 'pubmed_verified' : 'crossref_verified',
      verificationSource: item.source,
      verificationNote:
        item.source === 'pubmed'
          ? `Added directly from PubMed (PMID ${item.pmid}).`
          : `Added directly from Crossref${item.doi ? ` (DOI ${item.doi})` : ''}.`,
      verifiedAt: item.verifiedAt,
    };
    onUpdateEvidenceCards([newItem, ...cards]);
    setDbResults((prev) =>
      prev.filter((r) => (r.doi || r.pmid || r.title) !== (item.doi || item.pmid || item.title))
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            2. Research Notes
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Review, edit, or add verified facts and sources below. Approved notes ground every rewritten chapter without inventing citations.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onBuildGrounding}
            disabled={isBuilding || isSearchingMore}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 whitespace-nowrap ts-transition disabled:opacity-60"
          >
            {isBuilding ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            <span>{grounding ? 'Rebuild Sheet' : 'Build Evidence Sheet'}</span>
          </button>
          <button
            type="button"
            onClick={onNext}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 whitespace-nowrap ts-transition"
          >
            <span>Continue: 3. AI Writing</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {errorMessage && (
        <div role="alert" className="p-4 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {errorMessage}
        </div>
      )}

      {searchNotice && (
        <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
          {searchNotice}
        </div>
      )}

      {citationNotice && (
        <div className="p-3.5 rounded-lg bg-sky-50 border border-sky-200 text-xs text-sky-900 flex items-center justify-between gap-3">
          <span>{citationNotice}</span>
          <button
            type="button"
            onClick={() => setCitationNotice(null)}
            className="text-sky-800 font-medium hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Grounding Controls Row */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-slate-900">Source Grounding &amp; DOI Verification</h2>
          <p className="text-xs text-slate-600 tabular-nums">
            {includedCount} approved {includedCount === 1 ? 'card' : 'cards'} ·{' '}
            <span className={verifiedDoiCount > 0 ? 'text-emerald-700 font-medium' : ''}>
              {verifiedDoiCount} PubMed/Crossref verified
            </span>
            {mismatchCount > 0 ? (
              <span className="text-red-700 font-medium"> · {mismatchCount} mismatch</span>
            ) : null}
            {' · '}
            {references.length} uploaded {references.length === 1 ? 'paper' : 'papers'} ·{' '}
            Style: {topic.citationStyle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={enableSearchGrounding}
              onChange={(e) => onToggleSearchGrounding(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600"
            />
            <Globe className="w-3.5 h-3.5 text-slate-500" />
            <span>Web Search</span>
          </label>

          <button
            type="button"
            onClick={() => handleVerifyCards(cards)}
            disabled={cards.length === 0 || isVerifyingAll || isBuilding}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 whitespace-nowrap disabled:opacity-50"
          >
            {isVerifyingAll ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
            <span>{isVerifyingAll ? 'Verifying…' : 'Verify via PubMed / Crossref'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowDbLookup((prev) => !prev);
              if (!dbQuery && topic.title) setDbQuery(topic.title);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-sky-800 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100 whitespace-nowrap"
          >
            <Database className="w-3.5 h-3.5" />
            <span>Search PubMed / Crossref</span>
          </button>

          <button
            type="button"
            onClick={onSearchMoreSources}
            disabled={isSearchingMore || isBuilding}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap disabled:opacity-60"
          >
            {isSearchingMore ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            <span>AI Find More</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Manual</span>
          </button>
        </div>
      </div>

      {/* Live PubMed & Crossref Lookup Drawer */}
      {showDbLookup && (
        <section className="bg-white border border-sky-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Search PubMed &amp; Crossref Live</h3>
              <p className="text-xs text-slate-500">
                Look up real peer-reviewed records by topic keywords, paper title, exact DOI, or PMID.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowDbLookup(false)}
              className="p-1 text-slate-400 hover:text-slate-700"
              aria-label="Close database lookup"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleDbLookup} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={dbQuery}
              onChange={(e) => setDbQuery(e.target.value)}
              placeholder="Keywords, article title, DOI (10.1000/...), or PMID..."
              className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600/25 focus:border-sky-600"
            />
            <button
              type="submit"
              disabled={isLookingUp || dbQuery.trim().length < 3}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-sky-700 rounded-lg hover:bg-sky-800 disabled:opacity-60 whitespace-nowrap"
            >
              {isLookingUp ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              <span>Search Databases</span>
            </button>
          </form>

          {dbResults.length > 0 && (
            <ul className="divide-y divide-slate-100 border-t border-slate-100 max-h-72 overflow-y-auto">
              {dbResults.map((res, idx) => (
                <li key={`${res.doi || res.pmid || idx}`} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="text-xs font-semibold text-slate-900 leading-snug">{res.title}</div>
                    <div className="text-[11px] text-slate-600">
                      <span className="uppercase font-medium text-sky-800">{res.source}</span>
                      {' · '}
                      {res.authorYear} · {res.journal}
                      {res.doi ? ` · DOI: ${res.doi}` : ''}
                      {res.pmid ? ` · PMID: ${res.pmid}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAddVerifiedLookup(res)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Verified</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Add Manual Source Form */}
      {showAddForm && (
        <form
          onSubmit={handleAddManualSource}
          className="bg-white border border-indigo-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Add a Verified Source Card</h3>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="p-1 text-slate-400 hover:text-slate-700"
              aria-label="Close add source form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Key Fact or Finding *</label>
              <textarea
                required
                rows={2}
                value={newCard.keyFact}
                onChange={(e) => setNewCard((p) => ({ ...p, keyFact: e.target.value }))}
                placeholder="e.g., Prolonged static posture increases lower-back discomfort among office staff."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600/25 focus:border-indigo-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Sample Size / Statistic</label>
              <input
                type="text"
                value={newCard.sampleOrStat}
                onChange={(e) => setNewCard((p) => ({ ...p, sampleOrStat: e.target.value }))}
                placeholder="e.g., n = 340, 58.2% prevalence"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Author &amp; Year *</label>
              <input
                required
                type="text"
                value={newCard.authorYear}
                onChange={(e) => setNewCard((p) => ({ ...p, authorYear: e.target.value }))}
                placeholder="e.g., Sharma et al., 2024"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Journal / Organization</label>
              <input
                type="text"
                value={newCard.journalOrSource}
                onChange={(e) => setNewCard((p) => ({ ...p, journalOrSource: e.target.value }))}
                placeholder="e.g., WHO Occupational Health Report"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">DOI (optional)</label>
              <input
                type="text"
                value={newCard.doi}
                onChange={(e) => setNewCard((p) => ({ ...p, doi: e.target.value }))}
                placeholder="e.g., 10.1000/xyz123"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">PMID (optional)</label>
              <input
                type="text"
                value={newCard.pmid}
                onChange={(e) => setNewCard((p) => ({ ...p, pmid: e.target.value }))}
                placeholder="e.g., 38123456"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono text-xs"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Source URL (optional)</label>
              <input
                type="url"
                value={newCard.url}
                onChange={(e) => setNewCard((p) => ({ ...p, url: e.target.value }))}
                placeholder="https://doi.org/... or https://pubmed.ncbi.nlm.nih.gov/..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 text-xs font-medium text-white bg-indigo-700 rounded-lg hover:bg-indigo-800"
            >
              Save Source Card
            </button>
          </div>
        </form>
      )}

      {/* Empty State */}
      {cards.length === 0 && !isBuilding && (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-4">
          <BookMarked className="w-8 h-8 mx-auto text-slate-400" />
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-slate-900">
              Build your Evidence Sheet before writing
            </h3>
            <p className="text-sm text-slate-600 max-w-lg mx-auto">
              {references.length > 0
                ? 'We will extract real statistics, findings, and formatted citations directly from your uploaded research papers.'
                : 'No papers uploaded — Live Web Research will find real peer-reviewed studies and guideline stats to ground your document without fabricated citations.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onBuildGrounding}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 ts-transition"
          >
            <Search className="w-4 h-4" />
            <span>{references.length > 0 ? 'Extract Evidence Cards' : 'Find Verified Sources'}</span>
          </button>
        </div>
      )}

      {isBuilding && (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <Loader2 className="w-7 h-7 mx-auto animate-spin text-indigo-700" />
          <p className="text-sm font-medium text-slate-900">
            {references.length > 0
              ? 'Extracting facts & citations from your uploaded papers...'
              : 'Searching live academic & guideline sources...'}
          </p>
          <p className="text-xs text-slate-500">
            Never inventing DOIs, fake citations, or simulated study results.
          </p>
        </div>
      )}

      {/* Editable Evidence Cards Grid */}
      {cards.length > 0 && !isBuilding && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {cards.map((card) => {
            const isEditing = editingId === card.id;
            const badge = SOURCE_BADGE[card.sourceType] ?? SOURCE_BADGE.web_search;
            return (
              <article
                key={card.id}
                className={`bg-white border rounded-xl p-5 space-y-3 ts-transition ${
                  card.included ? 'border-slate-200' : 'border-slate-200 bg-slate-50/70 opacity-70'
                }`}
              >
                {isEditing ? (
                  <div className="space-y-2.5">
                    <textarea
                      rows={2}
                      value={draftCard.keyFact ?? ''}
                      onChange={(e) => setDraftCard((d) => ({ ...d, keyFact: e.target.value }))}
                      className="w-full px-3 py-2 text-sm border border-indigo-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={draftCard.sampleOrStat ?? ''}
                        onChange={(e) => setDraftCard((d) => ({ ...d, sampleOrStat: e.target.value }))}
                        placeholder="Sample / stat"
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                      />
                      <input
                        type="text"
                        value={draftCard.authorYear ?? ''}
                        onChange={(e) => setDraftCard((d) => ({ ...d, authorYear: e.target.value }))}
                        placeholder="Author & Year"
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                      />
                      <input
                        type="text"
                        value={draftCard.journalOrSource ?? ''}
                        onChange={(e) => setDraftCard((d) => ({ ...d, journalOrSource: e.target.value }))}
                        placeholder="Journal / Source"
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                      />
                      <input
                        type="text"
                        value={draftCard.doi ?? ''}
                        onChange={(e) => setDraftCard((d) => ({ ...d, doi: e.target.value }))}
                        placeholder="DOI (10.xxxx/...)"
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md font-mono"
                      />
                      <input
                        type="text"
                        value={draftCard.pmid ?? ''}
                        onChange={(e) => setDraftCard((d) => ({ ...d, pmid: e.target.value }))}
                        placeholder="PMID"
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md font-mono"
                      />
                      <input
                        type="url"
                        value={draftCard.url ?? ''}
                        onChange={(e) => setDraftCard((d) => ({ ...d, url: e.target.value }))}
                        placeholder="https://..."
                        className="col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                      />
                    </div>
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-md"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={saveEdit}
                        className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium text-white bg-indigo-700 rounded-md hover:bg-indigo-800"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Save</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-start justify-between gap-3">
                      <label className="inline-flex items-start gap-2.5 cursor-pointer flex-1 min-w-0">
                        <input
                          type="checkbox"
                          checked={card.included}
                          onChange={() => handleToggleInclude(card.id)}
                          className="mt-1 w-4 h-4 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600 shrink-0"
                        />
                        <span className="text-sm font-medium text-slate-900 leading-snug">
                          {card.keyFact}
                        </span>
                      </label>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleVerifyCards([card], card.id)}
                          disabled={verifyingCardId === card.id || isVerifyingAll}
                          title="Verify against PubMed / Crossref"
                          aria-label="Verify citation"
                          className="p-1.5 text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 rounded-md disabled:opacity-40"
                        >
                          {verifyingCardId === card.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ShieldCheck className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(card)}
                          aria-label="Edit evidence card"
                          className="p-1.5 text-slate-400 hover:text-indigo-700 hover:bg-indigo-50 rounded-md"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCard(card.id)}
                          aria-label="Delete evidence card"
                          className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pl-6 text-xs">
                      <span className={`px-2 py-0.5 rounded-full border font-medium ${badge.cls}`}>
                        {badge.label}
                      </span>
                      {card.sampleOrStat && (
                        <span className="font-mono text-[11px] text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                          {card.sampleOrStat}
                        </span>
                      )}
                      {card.verificationStatus === 'pubmed_verified' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>PubMed Verified{card.pmid ? ` · ${card.pmid}` : ''}</span>
                        </span>
                      ) : card.verificationStatus === 'crossref_verified' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Crossref DOI Verified</span>
                        </span>
                      ) : card.verificationStatus === 'mismatch' ? (
                        <span className="inline-flex items-center gap-1 text-red-700 font-medium">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>ID Not Found</span>
                        </span>
                      ) : card.verificationStatus === 'unverified' ? (
                        <span className="text-amber-700 font-medium">Unverified</span>
                      ) : card.verified ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>AI-Checked</span>
                        </span>
                      ) : null}
                    </div>

                    {card.verificationNote && (
                      <p className="pl-6 text-[11px] text-slate-500">{card.verificationNote}</p>
                    )}

                    <div className="pl-6 pt-1 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-800">{card.authorYear}</span>
                        {' · '}
                        <span>{card.journalOrSource}</span>
                        {card.doi ? <span className="font-mono text-[11px] text-slate-500"> · doi:{card.doi}</span> : null}
                      </div>
                      {card.url && /^https?:\/\//i.test(card.url) && (
                        <a
                          href={card.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-indigo-700 font-medium hover:underline shrink-0"
                        >
                          <span>View Source</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Reference Paper Excerpts */}
      {chunks.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Uploaded Paper Excerpts ({chunks.length} indexed chunks)
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-56 overflow-y-auto">
            {chunks.slice(0, 6).map((c) => (
              <div key={`${c.fileId}-${c.index}`} className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="text-xs font-medium text-slate-800 truncate">
                  {c.fileName} · Chunk {c.index + 1}
                  {c.isPrimary ? ' · Primary' : ''}
                </div>
                <p className="text-xs text-slate-600 line-clamp-3">{c.text}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
