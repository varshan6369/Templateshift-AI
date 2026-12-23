import type JSZip from 'jszip';
import type {
  EvidenceCard,
  MetadataScrubSummary,
  PreservationManifest,
  TemplateDocument,
  TopicConfig,
} from '../types/workspace';
import { escapeXmlText } from './docxXml';

export const MAX_TEMPLATE_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_REFERENCE_FILE_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_DOCX_ENTRIES = 1200;
export const MAX_DOCX_ENTRY_UNCOMPRESSED_BYTES = 25 * 1024 * 1024; // 25 MB per entry
export const MAX_DOCX_TOTAL_UNCOMPRESSED_BYTES = 120 * 1024 * 1024; // 120 MB total
export const MAX_ZIP_EXPANSION_RATIO = 80;

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function assertSafeFileSize(sizeBytes: number, maxBytes: number, label: string): void {
  if (sizeBytes <= 0) {
    throw new Error(`This ${label} file is empty.`);
  }
  if (sizeBytes > maxBytes) {
    throw new Error(
      `This ${label} file (${formatFileSize(sizeBytes)}) exceeds the ${formatFileSize(maxBytes)} safety limit. Please upload a smaller file.`
    );
  }
}

function getReportedUncompressedSize(entry: JSZip.JSZipObject): number {
  const internal = entry as unknown as { _data?: { uncompressedSize?: number } };
  const val = internal?._data?.uncompressedSize;
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : 0;
}

/**
 * Guards against zip bombs and abnormally dense archives before extracting XML or media.
 */
export function assertSafeDocxArchive(zip: JSZip, compressedBytes: number): void {
  const names = Object.keys(zip.files);
  if (names.length > MAX_DOCX_ENTRIES) {
    throw new Error(
      `This .docx archive contains too many internal entries (${names.length}, limit ${MAX_DOCX_ENTRIES}) and was blocked for safety.`
    );
  }

  let totalHintBytes = 0;
  for (const name of names) {
    const entry = zip.files[name];
    if (entry.dir) continue;
    const hint = getReportedUncompressedSize(entry);
    if (hint > MAX_DOCX_ENTRY_UNCOMPRESSED_BYTES) {
      throw new Error(
        `An internal item in this .docx ("${name}") exceeds the ${formatFileSize(MAX_DOCX_ENTRY_UNCOMPRESSED_BYTES)} uncompressed safety limit.`
      );
    }
    totalHintBytes += hint;
    if (totalHintBytes > MAX_DOCX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error(
        `This .docx expands beyond the ${formatFileSize(MAX_DOCX_TOTAL_UNCOMPRESSED_BYTES)} safety limit and was rejected as a possible zip bomb.`
      );
    }
  }

  if (compressedBytes > 0 && totalHintBytes > 1024 * 1024) {
    const ratio = totalHintBytes / compressedBytes;
    if (ratio > MAX_ZIP_EXPANSION_RATIO) {
      throw new Error(
        `This .docx has an unsafe compression ratio (${Math.round(ratio)}:1) and was rejected for safety.`
      );
    }
  }
}

/**
 * Reads a ZIP entry as UTF-8 text while enforcing a hard runtime byte cap
 * (protects even if central-directory uncompressed sizes were spoofed).
 */
export async function readSafeZipEntryText(
  entry: JSZip.JSZipObject,
  entryPath: string,
  maxBytes = MAX_DOCX_ENTRY_UNCOMPRESSED_BYTES
): Promise<string> {
  const bytes = await entry.async('uint8array');
  if (bytes.byteLength > maxBytes) {
    throw new Error(
      `Internal file "${entryPath}" expanded past the ${formatFileSize(maxBytes)} safety limit.`
    );
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Reads a ZIP entry as raw bytes while enforcing a hard runtime byte cap.
 */
export async function readSafeZipEntryBytes(
  entry: JSZip.JSZipObject,
  entryPath: string,
  maxBytes = MAX_DOCX_ENTRY_UNCOMPRESSED_BYTES
): Promise<Uint8Array> {
  const bytes = await entry.async('uint8array');
  if (bytes.byteLength > maxBytes) {
    throw new Error(
      `Internal file "${entryPath}" expanded past the ${formatFileSize(maxBytes)} safety limit.`
    );
  }
  return bytes;
}

function clearXmlTags(xml: string, tags: string[]): { xml: string; cleared: number } {
  let out = xml;
  let cleared = 0;
  for (const tag of tags) {
    const re = new RegExp(`(<${tag}(?:\\s[^>]*)?>)([\\s\\S]*?)(</${tag}>)`, 'gi');
    out = out.replace(re, (full, open: string, inner: string, close: string) => {
      if (inner.trim().length > 0) {
        cleared += 1;
        return `${open}${close}`;
      }
      return full;
    });
  }
  return { xml: out, cleared };
}

/**
 * Strips hidden revision markup, comments, author/company properties, custom properties,
 * and Word RSID fingerprints directly inside the loaded JSZip archive while preserving
 * valid OpenXML relationships so Microsoft Word / LibreOffice open the file cleanly.
 */
export async function scrubDocxMetadataInZip(zip: JSZip): Promise<MetadataScrubSummary> {
  let coreFieldsCleared = 0;
  let commentsRemoved = 0;
  let revisionMarkingsRemoved = 0;
  let customPropsRemoved = false;
  let rsidAttrsRemoved = 0;
  const notes: string[] = [];

  // 1. Scrub docProps/core.xml PII
  const coreEntry = zip.file('docProps/core.xml');
  if (coreEntry) {
    try {
      const rawCore = await readSafeZipEntryText(coreEntry, 'docProps/core.xml', 2 * 1024 * 1024);
      const { xml: cleanedCore, cleared } = clearXmlTags(rawCore, [
        'dc:creator',
        'cp:lastModifiedBy',
        'dc:title',
        'dc:subject',
        'dc:description',
        'cp:keywords',
        'cp:category',
        'cp:contentStatus',
      ]);
      if (cleared > 0) {
        zip.file('docProps/core.xml', cleanedCore);
        coreFieldsCleared += cleared;
        notes.push(`Cleared ${cleared} author/document propert${cleared === 1 ? 'y' : 'ies'}`);
      }
    } catch {
      // Keep original if unreadable
    }
  }

  // 2. Scrub Company / Manager from docProps/app.xml
  const appEntry = zip.file('docProps/app.xml');
  if (appEntry) {
    try {
      const rawApp = await readSafeZipEntryText(appEntry, 'docProps/app.xml', 2 * 1024 * 1024);
      const { xml: cleanedApp, cleared } = clearXmlTags(rawApp, ['Company', 'Manager']);
      if (cleared > 0) {
        zip.file('docProps/app.xml', cleanedApp);
        coreFieldsCleared += cleared;
        notes.push(`Cleared ${cleared} organization metadata field${cleared === 1 ? '' : 's'}`);
      }
    } catch {
      // ignore
    }
  }

  // 3. Empty docProps/custom.xml safely (keeps [Content_Types].xml & _rels valid in Word)
  const customEntry = zip.file('docProps/custom.xml');
  if (customEntry) {
    try {
      const rawCustom = await readSafeZipEntryText(customEntry, 'docProps/custom.xml', 2 * 1024 * 1024);
      if (/<property\b/i.test(rawCustom)) {
        zip.file(
          'docProps/custom.xml',
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"/>'
        );
        customPropsRemoved = true;
        notes.push('Cleared custom document properties');
      }
    } catch {
      // ignore
    }
  }

  // 4. Empty word/comments*.xml and word/people.xml safely (keeps relationships valid)
  for (const path of Object.keys(zip.files)) {
    if (/^word\/comments(Extended|Ids)?\.xml$/i.test(path)) {
      try {
        const raw = await readSafeZipEntryText(zip.file(path)!, path, 5 * 1024 * 1024);
        const matches = raw.match(/<w:comment\b/gi);
        const count = matches ? matches.length : 0;
        if (count > 0 || /<w:commentEx\b|<w:commentId\b/i.test(raw)) {
          const openMatch = raw.match(/<(w:comments(?:Extended|Ids)?)\b[^>]*>/i);
          const rootTag = openMatch ? openMatch[1] : 'w:comments';
          const header = openMatch ? openMatch[0].replace(/\/\s*>$/, '>') : `<${rootTag} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">`;
          zip.file(path, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${header}</${rootTag}>`);
          commentsRemoved += Math.max(count, 1);
        }
      } catch {
        // ignore
      }
    } else if (/^word\/people\.xml$/i.test(path)) {
      try {
        const raw = await readSafeZipEntryText(zip.file(path)!, path, 2 * 1024 * 1024);
        if (/<w15:person\b/i.test(raw)) {
          zip.file(
            path,
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w15:people xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"/>'
          );
          notes.push('Cleared reviewer identity list');
        }
      } catch {
        // ignore
      }
    }
  }
  if (commentsRemoved > 0) {
    notes.push(`Removed ${commentsRemoved} hidden comment${commentsRemoved === 1 ? '' : 's'}`);
  }

  // 5. Strip Track Changes markup, comment markers, and RSID attributes from document & headers/footers
  for (const path of Object.keys(zip.files)) {
    if (!/^word\/(document|header\d*|footer\d*)\.xml$/i.test(path)) continue;
    try {
      let xml = await readSafeZipEntryText(zip.file(path)!, path, MAX_DOCX_ENTRY_UNCOMPRESSED_BYTES);
      let modified = false;

      // Remove deleted Track Changes spans completely
      const delMatches = xml.match(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/gi);
      if (delMatches && delMatches.length > 0) {
        revisionMarkingsRemoved += delMatches.length;
        xml = xml.replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/gi, '');
        modified = true;
      }

      // Unwrap <w:ins> tags so accepted text remains without author metadata
      const insMatches = xml.match(/<w:ins\b[^>]*>/gi);
      if (insMatches && insMatches.length > 0) {
        revisionMarkingsRemoved += insMatches.length;
        xml = xml.replace(/<w:ins\b[^>]*>/gi, '').replace(/<\/w:ins>/gi, '');
        modified = true;
      }

      // Remove dangling comment range markers referencing scrubbed comments
      if (commentsRemoved > 0 && /<w:comment(?:RangeStart|RangeEnd|Reference)\b/i.test(xml)) {
        xml = xml.replace(/<w:comment(?:RangeStart|RangeEnd|Reference)\b[^>]*\/>/gi, '');
        xml = xml.replace(/<w:r>(?:\s*<w:rPr>[\s\S]*?<\/w:rPr>)?\s*<\/w:r>/gi, '');
        modified = true;
      }

      // Remove Word RSID editing fingerprints
      const rsidMatches = xml.match(/\s+w:rsid[A-Za-z]*="[^"]*"/g);
      if (rsidMatches && rsidMatches.length > 0) {
        rsidAttrsRemoved += rsidMatches.length;
        xml = xml.replace(/\s+w:rsid[A-Za-z]*="[^"]*"/g, '');
        modified = true;
      }

      if (modified) {
        zip.file(path, xml);
      }
    } catch {
      // leave untouched on error
    }
  }

  if (revisionMarkingsRemoved > 0) {
    notes.push(`Scrubbed ${revisionMarkingsRemoved} track-change revision${revisionMarkingsRemoved === 1 ? '' : 's'}`);
  }
  if (rsidAttrsRemoved > 0) {
    notes.push(`Stripped ${rsidAttrsRemoved} editing fingerprint attribute${rsidAttrsRemoved === 1 ? '' : 's'}`);
  }

  return {
    scrubbed:
      coreFieldsCleared > 0 ||
      commentsRemoved > 0 ||
      revisionMarkingsRemoved > 0 ||
      customPropsRemoved ||
      rsidAttrsRemoved > 0,
    coreFieldsCleared,
    commentsRemoved,
    revisionMarkingsRemoved,
    customPropsRemoved,
    rsidAttrsRemoved,
    notes,
  };
}

export interface AiDisclosureContent {
  heading: string;
  subtitle: string;
  paragraphs: string[];
  bulletItems: string[];
  footerNote: string;
}

/**
 * Generates an honest, transparent AI Assistance & Academic Integrity Disclosure appendix
 * aligned with global university and journal disclosure standards.
 */
export function buildAiDisclosureAppendix(
  template: TemplateDocument,
  manifest: PreservationManifest | null,
  evidenceCards: EvidenceCard[],
  topic: TopicConfig,
  rewrittenTexts: Record<string, string>
): AiDisclosureContent {
  const lockedSections = template.sections.filter(
    (s) => s.keepOriginalUnchanged || (s.sensitive && s.sensitiveAction === 'keep_original')
  );
  const adaptedUnits = template.units.filter(
    (u) => !u.locked && typeof rewrittenTexts[u.id] === 'string' && rewrittenTexts[u.id] !== u.text
  ).length;
  const approvedCards = evidenceCards.filter((c) => c.included);
  const verifiedCards = approvedCards.filter(
    (c) =>
      c.verificationStatus === 'pubmed_verified' ||
      c.verificationStatus === 'crossref_verified'
  );
  const dateLabel = new Date().toISOString().slice(0, 10);
  const studyLabel = topic.title.trim() || template.fileName;

  return {
    heading: 'Appendix: Statement of AI Assistance & Academic Integrity Disclosure',
    subtitle: `Prepared on ${dateLabel} for "${studyLabel}"`,
    paragraphs: [
      'This manuscript was adapted using TemplateShift AI solely as a document formatting, structural editing, and literature-grounded drafting assistant. All core research decisions, primary data collection, analytical interpretation, factual verification, and final submission approval remain the sole responsibility of the author(s).',
      'Original institutional layout elements (margins, typography, tables, headers, footers, emblems, and locked approval/certificate sections) were preserved without AI visual regeneration. Hidden document metadata and revision traces were scrubbed during ingestion to protect privacy.',
    ],
    bulletItems: [
      `Template & Editing Scope: ${adaptedUnits} text unit(s) adapted; ${lockedSections.length} of ${template.sections.length} section(s) locked unchanged.`,
      `Citation Grounding: ${approvedCards.length} approved evidence card(s) linked; ${verifiedCards.length} programmatically verified against PubMed / Crossref DOI records.`,
      `Primary Data Safeguard: AI was restricted from fabricating participant counts, survey results, p-values, DOIs, or interview quotes. Unverified local figures and missing primary data are flagged inline as placeholders for author completion.`,
      `Protected Entities: ${manifest ? manifest.lockedEntities.filter((e) => e.locked).length : 0} institutional/author name(s) locked verbatim.`,
      `Human Verification Required: Before formal submission, the author(s) confirm all citations, statistics, ethics/IRB approvals, institutional declarations, and university-specific AI disclosure rules have been reviewed and validated.`,
    ],
    footerNote:
      'Replace or expand this disclosure to match your university, supervisor, journal, or funding-body AI-use policy before final submission.',
  };
}

/**
 * Inserts the AI disclosure appendix as valid WordprocessingML paragraphs immediately
 * before the final `<w:sectPr>` inside `word/document.xml` (per ECMA-376 section rules).
 */
export function appendAiDisclosureToWordXml(
  documentXml: string,
  disclosure: AiDisclosureContent
): string {
  const mkParagraph = (
    text: string,
    opts?: { bold?: boolean; italic?: boolean; sizeHalfPt?: number; spaceBefore?: number; spaceAfter?: number; color?: string }
  ) => {
    const rPrParts = [
      opts?.bold ? '<w:b/>' : '',
      opts?.italic ? '<w:i/>' : '',
      `<w:sz w:val="${opts?.sizeHalfPt ?? 22}"/>`,
      opts?.color ? `<w:color w:val="${opts.color}"/>` : '',
    ].join('');
    const pPr = `<w:pPr><w:spacing w:before="${opts?.spaceBefore ?? 80}" w:after="${opts?.spaceAfter ?? 80}"/></w:pPr>`;
    return `<w:p>${pPr}<w:r><w:rPr>${rPrParts}</w:rPr><w:t xml:space="preserve">${escapeXmlText(text)}</w:t></w:r></w:p>`;
  };

  const pageBreak = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  const blocks: string[] = [
    pageBreak,
    mkParagraph(disclosure.heading, { bold: true, sizeHalfPt: 28, spaceBefore: 120, spaceAfter: 60 }),
    mkParagraph(disclosure.subtitle, { italic: true, sizeHalfPt: 20, color: '475569', spaceAfter: 160 }),
    ...disclosure.paragraphs.map((p) => mkParagraph(p, { sizeHalfPt: 22, spaceAfter: 120 })),
    ...disclosure.bulletItems.map((b) => mkParagraph(`• ${b}`, { sizeHalfPt: 20, spaceBefore: 40, spaceAfter: 60 })),
    mkParagraph(disclosure.footerNote, { italic: true, sizeHalfPt: 18, color: '64748B', spaceBefore: 160 }),
  ];

  const payload = blocks.join('');
  const bodyCloseIdx = documentXml.lastIndexOf('</w:body>');
  if (bodyCloseIdx === -1) return documentXml;

  // Insert strictly before the final top-level <w:sectPr> if present inside body end
  const tailSlice = documentXml.slice(0, bodyCloseIdx);
  const lastSectIdx = tailSlice.lastIndexOf('<w:sectPr');
  if (lastSectIdx !== -1) {
    // Ensure there's no closing paragraph tag between lastSectIdx and bodyCloseIdx
    const between = tailSlice.slice(lastSectIdx);
    if (!/<\/w:p\s*>/i.test(between)) {
      return documentXml.slice(0, lastSectIdx) + payload + documentXml.slice(lastSectIdx);
    }
  }

  return documentXml.slice(0, bodyCloseIdx) + payload + documentXml.slice(bodyCloseIdx);
}
