import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  detectScriptHint,
  escapeXmlText,
  parseWordXmlPart,
  patchWordXmlInPlace,
  unescapeXmlText,
} from './docxXml';
import { annotateDiffText, computeWordDiff } from './diff';
import {
  extractNumericTokens,
  verifyDocumentPrecision,
  verifyUnitPrecision,
} from './precisionVerifier';
import {
  ALL_PROVIDER_IDS,
  buildOpenAiChatUrl,
  computeProviderCooldownMs,
  extractJsonText,
  normalizeRoutingPreferences,
  rankProvidersForRequest,
  updateProviderHealth,
} from './aiRouter';
import {
  applyBulkSectionLock,
  applyBulkUnitLockInSection,
  computeEditabilityStats,
  getUnitLockReason,
  isUnitEditable,
  normalizeEditPolicy,
} from './editControls';
import { auditDocument, chunkReferenceFiles, selectRelevantChunks } from './audit';
import { buildRewriteBatches, buildSectionsFromUnits, isLexicalUnit } from './sectionBuilder';
import {
  findBatchUnitRepairTargets,
  packSectionsIntoRewriteJobs,
  selectRelevantPromptContext,
} from './rewriteOptimization';
import { computeDocumentSummary, formatReadingTime } from './documentStats';
import {
  classifyVisualAsset,
  pickClosestAspectRatio,
  sanitizeSvgMarkup,
} from './visualUtils';
import {
  MAX_DOCX_ENTRIES,
  appendAiDisclosureToWordXml,
  assertSafeDocxArchive,
  assertSafeFileSize,
  buildAiDisclosureAppendix,
  scrubDocxMetadataInZip,
} from './docSafety';
import {
  buildReferenceNgramIndex,
  computeSimilarityReport,
  getMatchedHighlightSegments,
  normalizeSimilarityTokens,
} from './similarity';
import {
  appendBibliographyToWordXml,
  auditCitationConsistency,
  buildBibtexExport,
  buildFormattedBibliography,
  buildRisExport,
  renumberCitationsAcrossChapters,
} from './citations';
import {
  BUILT_IN_UNIVERSITY_MANIFESTS,
  applyUniversityManifestToTemplate,
  buildAnonymizedManifestBlueprint,
  parseManifestPackJson,
  serializeManifestPack,
} from './manifestLibrary';
import { inspectDocumentFormatCompliance } from './formatCompliance';
import { buildSupervisorReviewHtml } from './supervisorReport';
import {
  classifySimilarityThreshold,
  parseExternalSimilarityReportText,
} from './externalSimilarity';
import { exportLosslessDocxBlob, parseDocxArrayBuffer } from './docxEngine';
import {
  createRateLimiter,
  validateFixLeakagePayload,
  validateGroundingPayload,
  validateManifestPayload,
  validateParaphrasePayload,
  validateRewritePayload,
} from './serverGuards';
import type {
  EvidenceCard,
  PreservationManifest,
  ReferenceFile,
  TemplateDocument,
  TemplateSection,
} from '../types/workspace';

test('escapeXmlText and unescapeXmlText round-trip XML special chars', () => {
  const original = `Dr. A & B <Study "2026"> 'exact'`;
  const escaped = escapeXmlText(original);
  assert.equal(escaped, 'Dr. A &amp; B &lt;Study &quot;2026&quot;&gt; &apos;exact&apos;');
  assert.equal(unescapeXmlText(escaped), original);
});

test('detectScriptHint identifies Tamil and Devanagari accurately', () => {
  assert.equal(detectScriptHint('கிட்டப்பார்வை மற்றும் கண் சோர்வு'), 'Tamil');
  assert.equal(detectScriptHint('स्वास्थ्य सर्वेक्षण'), 'Hindi/Devanagari');
  assert.equal(detectScriptHint('Regular English text'), undefined);
});

test('parseWordXmlPart and patchWordXmlInPlace preserve styles, attributes, and untouched XML byte-for-byte', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" mc:Ignorable="w14 wp14">
  <w:body>
    <w:p w14:paraId="001A"><w:pPr><w:pStyle w:val="Heading1"/><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="32"/></w:rPr><w:t>Screen-Time Myopia Study</w:t></w:r></w:p>
    <w:p w14:paraId="002B"><w:r><w:rPr><w:i/></w:rPr><w:t>St. Xavier College </w:t></w:r><w:r><w:t>of Nursing</w:t></w:r></w:p>
    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Myopia</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>40.8%</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
  </w:body>
</w:document>`;

  const parsed = parseWordXmlPart(xml, 'word/document.xml', 'document', 'doc');
  assert.equal(parsed.tables.length, 1);
  assert.equal(parsed.tables[0].rows, 1);
  assert.equal(parsed.tables[0].cols, 2);
  assert.equal(parsed.units.length, 4);
  assert.equal(parsed.units[0].kind, 'heading');
  assert.equal(parsed.units[1].text, 'St. Xavier College of Nursing');
  assert.equal(parsed.units[2].kind, 'table_cell');

  const patched = patchWordXmlInPlace(xml, parsed.units, {
    [parsed.units[0].id]: '  Ergonomics & Posture <Study>  ',
    [parsed.units[2].id]: 'Neck Pain',
  });

  // Formatting, namespace, attributes, and untouched multi-run paragraph remain byte-for-byte identical
  assert.ok(patched.includes('mc:Ignorable="w14 wp14"'));
  assert.ok(patched.includes('<w:p w14:paraId="001A"><w:pPr><w:pStyle w:val="Heading1"/><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="32"/></w:rPr><w:t xml:space="preserve">  Ergonomics &amp; Posture &lt;Study&gt;  </w:t></w:r></w:p>'));
  assert.ok(patched.includes('<w:p w14:paraId="002B"><w:r><w:rPr><w:i/></w:rPr><w:t>St. Xavier College </w:t></w:r><w:r><w:t>of Nursing</w:t></w:r></w:p>'));
  assert.ok(patched.includes('<w:t>Neck Pain</w:t>'));
  assert.ok(patched.includes('<w:t>40.8%</w:t>'));
});

test('JSZip DOCX round-trip keeps word/media bytes and styles.xml 100% identical', async () => {
  const mediaBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  const stylesXml = `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:styleId="Normal"/></w:styles>`;
  const docXml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Old topic</w:t></w:r></w:p></w:body></w:document>`;

  const zip = new JSZip();
  zip.file('word/media/emblem.png', mediaBytes);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/document.xml', docXml);

  const originalBuf = await zip.generateAsync({ type: 'uint8array' });
  const reloaded = await JSZip.loadAsync(originalBuf);
  const rawXml = await reloaded.file('word/document.xml')!.async('string');
  const parsed = parseWordXmlPart(rawXml, 'word/document.xml', 'document', 'doc');
  const patched = patchWordXmlInPlace(rawXml, parsed.units, { [parsed.units[0].id]: 'New topic' });
  reloaded.file('word/document.xml', patched);

  const exportedBuf = await reloaded.generateAsync({ type: 'uint8array' });
  const verify = await JSZip.loadAsync(exportedBuf);
  const exportedMedia = await verify.file('word/media/emblem.png')!.async('uint8array');
  const exportedStyles = await verify.file('word/styles.xml')!.async('string');
  const exportedDoc = await verify.file('word/document.xml')!.async('string');

  assert.deepEqual(exportedMedia, mediaBytes);
  assert.equal(exportedStyles, stylesXml);
  assert.ok(exportedDoc.includes('<w:t>New topic</w:t>'));
});

test('auditDocument catches banned leakages, skips kept certificates, verifies locked entities, evidence & action items', () => {
  const xmlUnits = parseWordXmlPart(
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Institutional Ethics Committee Approval Certificate</w:t></w:r></w:p>
      <w:p><w:r><w:t>Old myopia approval by Dr. Meenakshi Sundaram</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter 1: Introduction</w:t></w:r></w:p>
      <w:p><w:r><w:t>This study explores ergonomics and residual myopia risk.</w:t></w:r></w:p>
      <w:p><w:r><w:t>Collected value: [Insert your collected data] and [Verify local figure]</w:t></w:r></w:p>
    </w:body></w:document>`,
    'word/document.xml',
    'document',
    'doc'
  );
  const sections = buildSectionsFromUnits(xmlUnits.units);
  assert.equal(sections[0].kind, 'certificate_or_approval');
  assert.equal(sections[0].sensitiveAction, 'keep_original');

  const tpl: TemplateDocument = {
    id: 't1',
    fileName: 'test.docx',
    format: 'docx',
    fileSizeBytes: 100,
    pageCount: 2,
    units: xmlUnits.units,
    sections,
    tables: [],
    assets: [
      {
        id: 'a1',
        path: 'word/media/emblem.png',
        name: 'emblem.png',
        mimeType: 'image/png',
        sizeBytes: 10,
        dataUrl: '',
        pageNumber: 1,
        kind: 'emblem_or_logo',
        category: 'LOGO_SEAL',
        locked: true,
        action: 'keep_original',
      },
      {
        id: 'a2',
        path: 'word/media/ethics_scan.png',
        name: 'ethics_scan.png',
        mimeType: 'image/png',
        sizeBytes: 10,
        dataUrl: '',
        pageNumber: 2,
        kind: 'approval_certificate',
        category: 'OFFICIAL_SCAN',
        locked: true,
        action: 'replace_placeholder',
      },
    ],
    quickDetectedNames: [],
    headerPreview: [],
    footerPreview: [],
    uploadedAt: new Date().toISOString(),
  };

  const manifest: PreservationManifest = {
    oldTopicSummary: 'Myopia study',
    bannedTerms: [{ id: 'b1', term: 'myopia', category: 'keyword', active: true }],
    lockedEntities: [{ id: 'l1', value: 'Dr. Meenakshi Sundaram', category: 'person_guide', locked: true }],
    placeholdersNeeded: [],
    keepExactNamesLocked: true,
    generatedAt: new Date().toISOString(),
    sourceModel: 'gemini-3-flash-preview',
  };

  const evidenceCards: EvidenceCard[] = [
    {
      id: 'ev1',
      keyFact: 'Ergonomic intervention reduces neck pain by 31%',
      authorYear: 'Kumar et al., 2024',
      journalOrSource: 'WHO Occupational Review',
      citationText: 'Kumar et al. (2024). WHO Occupational Review.',
      sourceType: 'web_search',
      included: true,
      verified: true,
    },
    {
      id: 'ev2',
      keyFact: 'Excluded secondary note',
      authorYear: 'Anon, 2020',
      journalOrSource: 'Blog',
      citationText: 'Anon (2020).',
      sourceType: 'web_search',
      included: false,
      verified: false,
    },
  ];

  const audit = auditDocument(tpl, manifest, {}, evidenceCards);
  // Only the Chapter 1 occurrence counts; the Ethics Certificate is kept original
  assert.equal(audit.leakages.length, 1);
  assert.equal(audit.leakages[0].term, 'myopia');
  assert.equal(audit.entityChecks[0].present, true);
  assert.equal(audit.placeholders.length, 1);
  assert.equal(audit.evidenceSourcesLinked, 1);
  // 1 locked entity + 2 locked visual assets (emblem + ethics_scan) = 3 total; ethics_scan marked placeholder -> 2 intact
  assert.equal(audit.lockedVisualsTotal, 3);
  assert.equal(audit.lockedVisualsIntact, 2);
  // 1 text placeholder unit + 1 official scan placeholder = 2 student action items
  assert.equal(audit.studentActionItemsCount, 2);
  assert.equal(audit.mediaOriginalCount, 2);
});

test('classifyVisualAsset strictly separates LOGO_SEAL, OFFICIAL_SCAN, and TOPIC_VISUAL', () => {
  const logo = classifyVisualAsset('word/media/college_emblem.png', 0, 1);
  assert.equal(logo.category, 'LOGO_SEAL');
  assert.equal(logo.locked, true);

  const scan = classifyVisualAsset('word/media/ethics_signature_scan.jpg', 1, 2);
  assert.equal(scan.category, 'OFFICIAL_SCAN');
  assert.equal(scan.locked, true);

  const chart = classifyVisualAsset('word/media/figure1_chart.png', 2, 3);
  assert.equal(chart.category, 'TOPIC_VISUAL');
  assert.equal(chart.locked, false);
});

test('pickClosestAspectRatio selects nearest supported aspect ratio', () => {
  assert.equal(pickClosestAspectRatio(1600, 900), '16:9');
  assert.equal(pickClosestAspectRatio(1200, 900), '4:3');
  assert.equal(pickClosestAspectRatio(1000, 1000), '1:1');
  assert.equal(pickClosestAspectRatio(800, 1200), '2:3');
});

test('sanitizeSvgMarkup removes scripts, event handlers, foreignObject, and external links', () => {
  const dirty = `Here is svg: <svg viewBox="0 0 100 100" onload="alert(1)"><script>evil()</script><foreignObject><div/></foreignObject><image href="https://evil.com/x.png"/><rect width="50" height="50" onclick="bad()" fill="#3730A3"/></svg> trailing`;
  const clean = sanitizeSvgMarkup(dirty);
  assert.ok(clean.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(clean.includes('width="200"'));
  assert.ok(clean.includes('height="200"'));
  assert.ok(!clean.includes('<script'));
  assert.ok(!clean.includes('foreignObject'));
  assert.ok(!clean.includes('onload='));
  assert.ok(!clean.includes('onclick='));
  assert.ok(!clean.includes('https://evil.com'));
  assert.ok(clean.includes('<rect width="50" height="50" fill="#3730A3"/>'));
});

test('chunkReferenceFiles & selectRelevantChunks prioritize primary citation sources', () => {
  const refs: ReferenceFile[] = [
    {
      id: 'r1',
      name: 'secondary.txt',
      format: 'txt',
      sizeBytes: 100,
      wordCount: 20,
      pageCount: 1,
      text: 'General office wellness commentary about ergonomics and posture.',
      isPrimaryCitationSource: false,
      extractedAt: '',
    },
    {
      id: 'r2',
      name: 'primary.txt',
      format: 'txt',
      sizeBytes: 100,
      wordCount: 20,
      pageCount: 1,
      text: 'Primary WHO systematic review on ergonomics and lumbar support.',
      isPrimaryCitationSource: true,
      extractedAt: '',
    },
  ];

  const chunks = chunkReferenceFiles(refs, 200, 20);
  const picked = selectRelevantChunks(chunks, 'ergonomics lumbar', 1, 500);
  assert.equal(picked.length, 1);
  assert.equal(picked[0].fileName, 'primary.txt');
});

test('computeWordDiff produces accurate equal/remove/add tokens', () => {
  const diff = computeWordDiff('Screen time causes myopia', 'Poor posture causes discomfort');
  assert.ok(diff.some((d) => d.type === 'remove' && d.value.includes('myopia')));
  assert.ok(diff.some((d) => d.type === 'add' && d.value.includes('discomfort')));
  assert.ok(diff.some((d) => d.type === 'equal' && d.value.includes('causes')));
});

test('assertSafeFileSize and assertSafeDocxArchive enforce upload and zip-entry safety limits', async () => {
  assert.doesNotThrow(() => assertSafeFileSize(1024, 2048, 'DOCX template'));
  assert.throws(() => assertSafeFileSize(0, 2048, 'DOCX template'), /empty/i);
  assert.throws(() => assertSafeFileSize(4096, 2048, 'DOCX template'), /safety limit/i);

  const safeZip = new JSZip();
  safeZip.file('word/document.xml', '<w:document/>');
  assert.doesNotThrow(() => assertSafeDocxArchive(safeZip, 512));

  const tooManyZip = new JSZip();
  for (let i = 0; i <= MAX_DOCX_ENTRIES; i++) {
    tooManyZip.file(`word/part_${i}.xml`, 'x');
  }
  assert.throws(() => assertSafeDocxArchive(tooManyZip, 1024), /too many internal entries/i);
});

test('scrubDocxMetadataInZip clears PII properties, comments, revisions, and RSIDs while keeping valid XML', async () => {
  const zip = new JSZip();
  zip.file(
    'docProps/core.xml',
    '<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties><dc:creator>Dr. Hidden Author</dc:creator><cp:lastModifiedBy>Reviewer X</cp:lastModifiedBy><dc:title>Secret Draft</dc:title></cp:coreProperties>'
  );
  zip.file(
    'docProps/app.xml',
    '<?xml version="1.0" encoding="UTF-8"?><Properties><Company>Private Lab</Company><Manager>Lead PI</Manager></Properties>'
  );
  zip.file(
    'docProps/custom.xml',
    '<?xml version="1.0" encoding="UTF-8"?><Properties><property fmtid="{000}" pid="2" name="InternalID"><vt:lpwstr>991</vt:lpwstr></property></Properties>'
  );
  zip.file(
    'word/comments.xml',
    '<?xml version="1.0" encoding="UTF-8"?><w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="1" w:author="Advisor"><w:p><w:r><w:t>Confidential note</w:t></w:r></w:p></w:comment></w:comments>'
  );
  zip.file(
    'word/people.xml',
    '<?xml version="1.0" encoding="UTF-8"?><w15:people xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w15:person w15:author="Advisor"/></w15:people>'
  );
  zip.file(
    'word/document.xml',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p w:rsidR="00AB12CD"><w:ins w:id="1" w:author="Editor"><w:r><w:t>Accepted text</w:t></w:r></w:ins><w:del w:id="2" w:author="Editor"><w:r><w:delText>Deleted text</w:delText></w:r></w:del><w:commentRangeStart w:id="1"/><w:commentRangeEnd w:id="1"/><w:r><w:commentReference w:id="1"/></w:r></w:p></w:body></w:document>'
  );

  const summary = await scrubDocxMetadataInZip(zip);
  assert.equal(summary.scrubbed, true);
  assert.equal(summary.coreFieldsCleared, 5);
  assert.equal(summary.commentsRemoved, 1);
  assert.equal(summary.customPropsRemoved, true);
  assert.equal(summary.revisionMarkingsRemoved, 2);
  assert.equal(summary.rsidAttrsRemoved, 1);

  const core = await zip.file('docProps/core.xml')!.async('string');
  assert.ok(!core.includes('Dr. Hidden Author'));
  assert.ok(!core.includes('Reviewer X'));
  assert.ok(!core.includes('Secret Draft'));

  const app = await zip.file('docProps/app.xml')!.async('string');
  assert.ok(!app.includes('Private Lab'));
  assert.ok(!app.includes('Lead PI'));

  const custom = await zip.file('docProps/custom.xml')!.async('string');
  assert.ok(custom.includes('<Properties'));
  assert.ok(!custom.includes('InternalID'));

  const comments = await zip.file('word/comments.xml')!.async('string');
  assert.ok(comments.includes('<w:comments'));
  assert.ok(!comments.includes('Confidential note'));

  const people = await zip.file('word/people.xml')!.async('string');
  assert.ok(people.includes('<w15:people'));
  assert.ok(!people.includes('Advisor'));

  const doc = await zip.file('word/document.xml')!.async('string');
  assert.ok(doc.includes('Accepted text'));
  assert.ok(!doc.includes('Deleted text'));
  assert.ok(!doc.includes('<w:ins'));
  assert.ok(!doc.includes('<w:del'));
  assert.ok(!doc.includes('commentRange'));
  assert.ok(!doc.includes('w:rsidR'));
});

test('buildAiDisclosureAppendix and appendAiDisclosureToWordXml insert valid disclosure before final sectPr', () => {
  const xml =
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Body text</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>';
  const tpl: TemplateDocument = {
    id: 't2',
    fileName: 'thesis.docx',
    format: 'docx',
    fileSizeBytes: 500,
    pageCount: 1,
    units: [
      {
        id: 'u1',
        sourceFile: 'word/document.xml',
        pageNumber: 1,
        sectionId: 's1',
        kind: 'paragraph',
        text: 'Original',
        wordCount: 1,
        locked: false,
      },
    ],
    sections: [
      {
        id: 's1',
        title: 'Introduction',
        kind: 'chapter',
        pageStart: 1,
        pageEnd: 1,
        unitIds: ['u1'],
        wordCount: 1,
        sensitive: false,
        keepOriginalUnchanged: false,
        status: 'done',
      },
    ],
    tables: [],
    assets: [],
    quickDetectedNames: [],
    headerPreview: [],
    footerPreview: [],
    uploadedAt: new Date().toISOString(),
  };
  const cards: EvidenceCard[] = [
    {
      id: 'c1',
      keyFact: 'Verified finding <A&B>',
      authorYear: 'Smith, 2025',
      journalOrSource: 'Nature',
      citationText: 'Smith (2025). Nature.',
      sourceType: 'crossref',
      doi: '10.1038/example',
      verificationStatus: 'crossref_verified',
      included: true,
      verified: true,
    },
  ];
  const disclosure = buildAiDisclosureAppendix(
    tpl,
    null,
    cards,
    {
      title: 'Sleep & Memory Study',
      notes: 'PhD chapter draft',
      citationStyle: 'APA',
    },
    { u1: 'Adapted text' }
  );

  assert.ok(disclosure.subtitle.includes('Sleep & Memory Study'));
  assert.ok(disclosure.bulletItems.some((b) => b.includes('1 programmatically verified against PubMed / Crossref')));

  const appended = appendAiDisclosureToWordXml(xml, disclosure);
  const disclosureIdx = appended.indexOf('Appendix: Statement of AI Assistance');
  const sectIdx = appended.indexOf('<w:sectPr>');
  assert.ok(disclosureIdx > -1);
  assert.ok(sectIdx > disclosureIdx);
  assert.ok(appended.includes('Sleep &amp; Memory Study'));
});

test('auditDocument flags unlocked sensitive/ethics sections and counts verified PubMed/Crossref citations', () => {
  const tpl: TemplateDocument = {
    id: 't3',
    fileName: 'irb_test.docx',
    format: 'docx',
    fileSizeBytes: 200,
    pageCount: 2,
    units: [
      {
        id: 'u1',
        sourceFile: 'word/document.xml',
        pageNumber: 1,
        sectionId: 'sec-ethics',
        kind: 'heading',
        text: 'IRB Ethics Approval & Informed Consent',
        wordCount: 6,
        locked: false,
      },
      {
        id: 'u2',
        sourceFile: 'word/document.xml',
        pageNumber: 2,
        sectionId: 'sec-results',
        kind: 'heading',
        text: 'Primary Data Results',
        wordCount: 3,
        locked: false,
      },
    ],
    sections: [
      {
        id: 'sec-ethics',
        title: 'IRB Ethics Approval & Informed Consent',
        kind: 'general',
        pageStart: 1,
        pageEnd: 1,
        unitIds: ['u1'],
        wordCount: 6,
        sensitive: false,
        keepOriginalUnchanged: false,
        status: 'pending',
      },
      {
        id: 'sec-results',
        title: 'Primary Data Results',
        kind: 'results_primary_data',
        pageStart: 2,
        pageEnd: 2,
        unitIds: ['u2'],
        wordCount: 3,
        sensitive: true,
        sensitiveAction: 'keep_original',
        keepOriginalUnchanged: true,
        status: 'skipped',
      },
    ],
    tables: [],
    assets: [],
    quickDetectedNames: [],
    headerPreview: [],
    footerPreview: [],
    uploadedAt: new Date().toISOString(),
  };

  const cards: EvidenceCard[] = [
    {
      id: 'p1',
      keyFact: 'PubMed verified note',
      authorYear: 'Lee, 2024',
      journalOrSource: 'Lancet',
      citationText: 'Lee (2024).',
      sourceType: 'pubmed',
      pmid: '12345678',
      verificationStatus: 'pubmed_verified',
      included: true,
      verified: true,
    },
    {
      id: 'c1',
      keyFact: 'Unverified note',
      authorYear: 'Anon, 2023',
      journalOrSource: 'Preprint',
      citationText: 'Anon (2023).',
      sourceType: 'web_search',
      verificationStatus: 'unverified',
      included: true,
      verified: false,
    },
  ];

  const audit = auditDocument(tpl, null, {}, cards);
  assert.equal(audit.unlockedSensitiveSections.length, 1);
  assert.equal(audit.unlockedSensitiveSections[0].sectionId, 'sec-ethics');
  assert.equal(audit.evidenceSourcesLinked, 2);
  assert.equal(audit.verifiedCitationsCount, 1);
});

test('computeSimilarityReport detects verbatim overlap, merges matched phrases, supports Unicode, and skips locked sections', () => {
  assert.deepEqual(
    normalizeSimilarityTokens('Ergonomic, interventions! (2025) — Tamil: கிட்டப்பார்வை ஆய்வு'),
    ['ergonomic', 'interventions', '2025', 'tamil', 'கிட்டப்பார்வை', 'ஆய்வு']
  );

  const refs: ReferenceFile[] = [
    {
      id: 'ref-1',
      name: 'ergonomics_review_2025.pdf',
      format: 'pdf',
      sizeBytes: 1200,
      wordCount: 30,
      pageCount: 2,
      text: 'Structured ergonomic workstation adjustments significantly reduced chronic cervical pain among remote university researchers across six academic departments.',
      isPrimaryCitationSource: true,
      extractedAt: new Date().toISOString(),
    },
    {
      id: 'ref-2',
      name: 'unrelated_paper.txt',
      format: 'txt',
      sizeBytes: 200,
      wordCount: 10,
      pageCount: 1,
      text: 'Quantum entanglement experiments demonstrate non-local photon correlations in optical cavities.',
      isPrimaryCitationSource: false,
      extractedAt: new Date().toISOString(),
    },
  ];

  const tpl: TemplateDocument = {
    id: 't-sim',
    fileName: 'draft.docx',
    format: 'docx',
    fileSizeBytes: 500,
    pageCount: 1,
    units: [
      {
        id: 'u-copy',
        sourceFile: 'word/document.xml',
        pageNumber: 1,
        sectionId: 'sec-body',
        kind: 'paragraph',
        text: 'Original template line about sleep.',
        wordCount: 5,
        locked: false,
      },
      {
        id: 'u-orig',
        sourceFile: 'word/document.xml',
        pageNumber: 1,
        sectionId: 'sec-body',
        kind: 'paragraph',
        text: 'Old template paragraph.',
        wordCount: 3,
        locked: false,
      },
      {
        id: 'u-locked',
        sourceFile: 'word/document.xml',
        pageNumber: 1,
        sectionId: 'sec-cert',
        kind: 'paragraph',
        text: 'Structured ergonomic workstation adjustments significantly reduced chronic cervical pain.',
        wordCount: 9,
        locked: true,
      },
    ],
    sections: [
      {
        id: 'sec-body',
        title: 'Literature Review',
        kind: 'chapter',
        pageStart: 1,
        pageEnd: 1,
        unitIds: ['u-copy', 'u-orig'],
        wordCount: 8,
        sensitive: false,
        keepOriginalUnchanged: false,
        status: 'done',
      },
      {
        id: 'sec-cert',
        title: 'Ethics Certificate',
        kind: 'certificate_or_approval',
        pageStart: 1,
        pageEnd: 1,
        unitIds: ['u-locked'],
        wordCount: 9,
        sensitive: true,
        sensitiveAction: 'keep_original',
        keepOriginalUnchanged: true,
        status: 'skipped',
      },
    ],
    tables: [],
    assets: [],
    quickDetectedNames: [],
    headerPreview: [],
    footerPreview: [],
    uploadedAt: new Date().toISOString(),
  };

  const rewrittenTexts = {
    'u-copy':
      'Recent evidence shows structured ergonomic workstation adjustments significantly reduced chronic cervical pain among remote university researchers.',
    'u-orig':
      'By contrast, this revised paragraph uses completely fresh wording about break schedules and seated posture awareness.',
  };

  const index = buildReferenceNgramIndex(refs, 5);
  const report = computeSimilarityReport(tpl, rewrittenTexts, refs, 5, index);

  assert.equal(report.hasReferences, true);
  assert.equal(report.unitsChecked, 2); // locked certificate unit excluded
  assert.equal(report.flaggedUnitsCount, 1);
  assert.equal(report.unitResults['u-copy'].level, 'high');
  assert.equal(report.unitResults['u-copy'].topSourceName, 'ergonomics_review_2025.pdf');
  assert.ok(report.unitResults['u-copy'].matchedPhrases[0].includes('ergonomic workstation adjustments'));
  assert.equal(report.unitResults['u-orig'].scorePercent, 0);
  assert.equal(report.bySource[0].fileName, 'ergonomics_review_2025.pdf');
  assert.equal(report.bySource[1].matchedShingles, 0);
  assert.ok(report.overallScorePercent > 20);
  assert.equal(report.unitResults['u-locked'], undefined);

  // When paraphrased cleanly, score drops to 0 in real time
  const cleanReport = computeSimilarityReport(
    tpl,
    {
      ...rewrittenTexts,
      'u-copy': 'Adjusting home desk setups lowered ongoing neck discomfort reported by faculty working off campus.',
    },
    refs,
    5,
    index
  );
  assert.equal(cleanReport.overallScorePercent, 0);
  assert.equal(cleanReport.flaggedUnitsCount, 0);
});

test('similarity excludeQuotesAndRefs and getMatchedHighlightSegments handle quoted passages safely', () => {
  const refs: ReferenceFile[] = [
    {
      id: 'ref-q',
      name: 'source.pdf',
      format: 'pdf',
      sizeBytes: 100,
      wordCount: 20,
      pageCount: 1,
      text: 'Long-term sleep deprivation impairs working memory consolidation in healthy adult learners.',
      isPrimaryCitationSource: true,
      extractedAt: new Date().toISOString(),
    },
  ];
  const tpl: TemplateDocument = {
    id: 't-quote',
    fileName: 'q.docx',
    format: 'docx',
    fileSizeBytes: 100,
    pageCount: 1,
    units: [
      {
        id: 'u-q',
        sourceFile: 'word/document.xml',
        pageNumber: 1,
        sectionId: 's-body',
        kind: 'paragraph',
        text: 'Old line.',
        wordCount: 2,
        locked: false,
      },
      {
        id: 'u-r',
        sourceFile: 'word/document.xml',
        pageNumber: 2,
        sectionId: 's-ref',
        kind: 'paragraph',
        text: 'Long-term sleep deprivation impairs working memory consolidation in healthy adult learners.',
        wordCount: 11,
        locked: false,
      },
    ],
    sections: [
      {
        id: 's-body',
        title: 'Discussion',
        kind: 'chapter',
        pageStart: 1,
        pageEnd: 1,
        unitIds: ['u-q'],
        wordCount: 2,
        status: 'done',
      },
      {
        id: 's-ref',
        title: 'References',
        kind: 'references',
        pageStart: 2,
        pageEnd: 2,
        unitIds: ['u-r'],
        wordCount: 11,
        status: 'done',
      },
    ],
    tables: [],
    assets: [],
    quickDetectedNames: [],
    headerPreview: [],
    footerPreview: [],
    uploadedAt: new Date().toISOString(),
  };

  const quotedText =
    'As noted in the review, "Long-term sleep deprivation impairs working memory consolidation in healthy adult learners" (Doe, 2025).';
  const excludedReport = computeSimilarityReport(tpl, { 'u-q': quotedText }, refs, 5, undefined, {
    excludeQuotesAndRefs: true,
  });
  assert.equal(excludedReport.unitsChecked, 1); // references section skipped
  assert.equal(excludedReport.overallScorePercent, 0); // quoted passage excluded

  const includedReport = computeSimilarityReport(tpl, { 'u-q': quotedText }, refs, 5, undefined, {
    excludeQuotesAndRefs: false,
  });
  assert.equal(includedReport.unitsChecked, 2);
  assert.ok(includedReport.overallScorePercent > 40);

  const segs = getMatchedHighlightSegments(quotedText, [
    'long term sleep deprivation impairs working memory',
  ]);
  assert.ok(segs.some((s) => s.matched && s.text.includes('sleep deprivation impairs')));
  assert.equal(segs.map((s) => s.text).join(''), quotedText);
});

test('citations builder formats bibliography, exports BibTeX/RIS, appends DOCX XML, and audits in-text sync', () => {
  const cards: EvidenceCard[] = [
    {
      id: 'c1',
      keyFact: 'Posture breaks cut strain by 28%',
      authorYear: 'Patel et al., 2024',
      journalOrSource: 'Ergonomics Today',
      citationText: 'Patel, R., & Kim, S. (2024). Posture breaks cut strain. Ergonomics Today.',
      doi: '10.1000/ergo.2024',
      pmid: '99887766',
      url: 'https://doi.org/10.1000/ergo.2024',
      sourceType: 'crossref',
      verificationStatus: 'crossref_verified',
      included: true,
      verified: true,
    },
    {
      id: 'c2',
      keyFact: 'Unused background review',
      authorYear: 'Zimmerman, 2021',
      journalOrSource: 'Annual Review',
      citationText: 'Zimmerman, A. (2021). Annual Review.',
      sourceType: 'pubmed',
      verificationStatus: 'pubmed_verified',
      included: true,
      verified: true,
    },
  ];

  const bib = buildFormattedBibliography(cards, 'APA');
  assert.equal(bib.totalCount, 2);
  assert.equal(bib.verifiedCount, 2);
  assert.ok(bib.entries[0].text.includes('Patel'));
  assert.ok(bib.entries[0].text.includes('https://doi.org/10.1000/ergo.2024'));

  const bibtex = buildBibtexExport(cards);
  assert.ok(bibtex.includes('@article{patel2024_1,'));
  assert.ok(bibtex.includes('doi = {10.1000/ergo.2024}'));

  const ris = buildRisExport(cards);
  assert.ok(ris.includes('TY  - JOUR'));
  assert.ok(ris.includes('DO  - 10.1000/ergo.2024'));
  assert.ok(ris.includes('ER  -'));

  const docXml =
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Body</w:t></w:r></w:p><w:sectPr/></w:body></w:document>';
  const withBib = appendBibliographyToWordXml(docXml, bib);
  assert.ok(withBib.indexOf('References (APA)') > -1);
  assert.ok(withBib.indexOf('<w:sectPr/>') > withBib.indexOf('References (APA)'));

  const tpl: TemplateDocument = {
    id: 't-cit',
    fileName: 'cit.docx',
    format: 'docx',
    fileSizeBytes: 100,
    pageCount: 1,
    units: [
      {
        id: 'u1',
        sourceFile: 'word/document.xml',
        pageNumber: 1,
        sectionId: 's1',
        kind: 'paragraph',
        text: 'Old text.',
        wordCount: 2,
        locked: false,
      },
    ],
    sections: [
      {
        id: 's1',
        title: 'Chapter 1',
        kind: 'chapter',
        pageStart: 1,
        pageEnd: 1,
        unitIds: ['u1'],
        wordCount: 2,
        status: 'done',
      },
    ],
    tables: [],
    assets: [],
    quickDetectedNames: [],
    headerPreview: [],
    footerPreview: [],
    uploadedAt: new Date().toISOString(),
  };

  const sync = auditCitationConsistency(
    tpl,
    { u1: 'Breaks help (Patel et al., 2024), confirming earlier work (Ghost, 2022) and [3].' },
    cards
  );
  assert.equal(sync.inTextCitationsFound, 3);
  assert.equal(sync.matchedCount, 1);
  assert.equal(sync.missingInBibliography.length, 2);
  assert.equal(sync.uncitedCards.length, 1);
  assert.equal(sync.uncitedCards[0].cardId, 'c2');
});

test('renumberCitationsAcrossChapters handles Vancouver/IEEE sequential compaction and APA alphabetical sync', () => {
  const cards: EvidenceCard[] = [
    {
      id: 'c-z',
      keyFact: 'Fact Z',
      authorYear: 'Zhou, 2024',
      journalOrSource: 'J1',
      citationText: 'Zhou (2024).',
      sourceType: 'pubmed',
      verificationStatus: 'pubmed_verified',
      included: true,
      verified: true,
    },
    {
      id: 'c-a',
      keyFact: 'Fact A',
      authorYear: 'Adams, 2021',
      journalOrSource: 'J2',
      citationText: 'Adams (2021).',
      sourceType: 'crossref',
      verificationStatus: 'crossref_verified',
      included: true,
      verified: true,
    },
    {
      id: 'c-m',
      keyFact: 'Fact M',
      authorYear: 'Meyer, 2023',
      journalOrSource: 'J3',
      citationText: 'Meyer (2023).',
      sourceType: 'crossref',
      verificationStatus: 'crossref_verified',
      included: true,
      verified: true,
    },
  ];

  const tpl: TemplateDocument = {
    id: 't-renum',
    fileName: 'chapters.docx',
    format: 'docx',
    fileSizeBytes: 100,
    pageCount: 2,
    units: [
      {
        id: 'u1',
        sourceFile: 'word/document.xml',
        pageNumber: 1,
        sectionId: 's1',
        kind: 'paragraph',
        text: 'Old 1',
        wordCount: 2,
        locked: false,
      },
      {
        id: 'u2',
        sourceFile: 'word/document.xml',
        pageNumber: 2,
        sectionId: 's2',
        kind: 'paragraph',
        text: 'Old 2',
        wordCount: 2,
        locked: false,
      },
    ],
    sections: [
      { id: 's1', title: 'Chapter 1', kind: 'chapter', pageStart: 1, pageEnd: 1, unitIds: ['u1'], wordCount: 2, status: 'done' },
      { id: 's2', title: 'Chapter 2', kind: 'chapter', pageStart: 2, pageEnd: 2, unitIds: ['u2'], wordCount: 2, status: 'done' },
    ],
    tables: [],
    assets: [],
    quickDetectedNames: [],
    headerPreview: [],
    footerPreview: [],
    uploadedAt: new Date().toISOString(),
  };

  // Vancouver: Meyer appears first -> [1], Zhou -> [2], Adams -> [3]; consecutive [1, 2, 3] compacts to [1–3]
  const van = renumberCitationsAcrossChapters(
    tpl,
    {
      u1: 'First study [3] and second (Zhou, 2024).',
      u2: 'Combined evidence [2, 3] plus [1] and full [1, 2, 3].',
    },
    cards,
    'Vancouver'
  );
  assert.equal(van.style, 'Vancouver');
  assert.equal(van.updatedRewrittenTexts.u1, 'First study [1] and second [2].');
  assert.equal(van.updatedRewrittenTexts.u2, 'Combined evidence [1, 3] plus [2] and full [1–3].');
  assert.deepEqual(
    van.reorderedEvidenceCards.map((c) => c.id),
    ['c-m', 'c-z', 'c-a']
  );

  // APA: converts [1] to author-year, sorts multi-citation groups alphabetically, and sorts cards A-Z
  const apa = renumberCitationsAcrossChapters(
    tpl,
    {
      u1: 'Bracket cite [1] and mixed (Zhou, 2024; Adams, 2021).',
      u2: 'Pair [1, 2].',
    },
    cards,
    'APA'
  );
  assert.equal(apa.style, 'APA');
  assert.equal(apa.updatedRewrittenTexts.u1, 'Bracket cite (Zhou, 2024) and mixed (Adams, 2021; Zhou, 2024).');
  assert.equal(apa.updatedRewrittenTexts.u2, 'Pair (Adams, 2021; Zhou, 2024).');
  assert.deepEqual(
    apa.reorderedEvidenceCards.map((c) => c.id),
    ['c-a', 'c-m', 'c-z']
  );
});

test('manifestLibrary strips personal names, applies lock rules, and validates imported JSON packs', () => {
  const tpl: TemplateDocument = {
    id: 't-ml',
    fileName: 'med_thesis.docx',
    format: 'docx',
    fileSizeBytes: 200,
    pageCount: 2,
    units: [
      { id: 'u-eth', sourceFile: 'word/document.xml', pageNumber: 1, sectionId: 's-eth', kind: 'paragraph', text: 'IEC text', wordCount: 2, locked: false },
      { id: 'u-lit', sourceFile: 'word/document.xml', pageNumber: 2, sectionId: 's-lit', kind: 'paragraph', text: 'Lit review', wordCount: 2, locked: false },
    ],
    sections: [
      { id: 's-eth', title: 'Ethics Committee Approval', kind: 'general', pageStart: 1, pageEnd: 1, unitIds: ['u-eth'], wordCount: 2, sensitive: true, sensitiveAction: 'keep_original', keepOriginalUnchanged: true, status: 'skipped' },
      { id: 's-lit', title: 'Literature Review', kind: 'chapter', pageStart: 2, pageEnd: 2, unitIds: ['u-lit'], wordCount: 2, status: 'pending' },
    ],
    tables: [],
    assets: [
      {
        id: 'a-seal',
        path: 'word/media/crest.png',
        name: 'crest.png',
        mimeType: 'image/png',
        sizeBytes: 120,
        dataUrl: 'data:image/png;base64,AA==',
        pageNumber: 1,
        kind: 'emblem_or_logo',
        category: 'LOGO_SEAL',
        action: 'keep_original',
        locked: false,
      },
    ],
    quickDetectedNames: [],
    headerPreview: [],
    footerPreview: [],
    uploadedAt: new Date().toISOString(),
  };

  const manifest: PreservationManifest = {
    generatedAt: new Date().toISOString(),
    sourceModel: 'test',
    oldTopicSummary: 'Old topic',
    keepExactNamesLocked: true,
    lockedEntities: [
      { id: 'e1', value: 'State Medical University', category: 'university', locked: true },
      { id: 'e2', value: 'Dr. Secret Author', category: 'person_author', locked: true },
      { id: 'e3', value: 'Prof. Secret Guide', category: 'person_guide', locked: true },
    ],
    bannedTerms: [{ id: 'b1', term: 'old keyword', category: 'keyword', active: true }],
    placeholdersNeeded: [],
  };

  const bp = buildAnonymizedManifestBlueprint(
    { name: 'SMU MD Blueprint', university: 'State Medical University', department: 'Medicine', degree: 'MD' },
    tpl,
    manifest,
    { title: 'Cardiac Rehabilitation', notes: '', citationStyle: 'Vancouver', writingStyle: 'scholarly_natural' }
  );

  const serialized = serializeManifestPack([bp]);
  assert.ok(!serialized.includes('Dr. Secret Author'));
  assert.ok(!serialized.includes('Prof. Secret Guide'));
  assert.ok(!bp.lockedEntityCategories.includes('person_author'));
  assert.ok(!bp.lockedEntityCategories.includes('person_guide'));

  const reparsed = parseManifestPackJson(serialized);
  assert.equal(reparsed.length, 1);
  assert.equal(reparsed[0].citationStyle, 'Vancouver');

  // Apply to a fresh unlocked template with matching title and seal
  const unlockedTpl: TemplateDocument = {
    ...tpl,
    sections: tpl.sections.map((s) => ({ ...s, keepOriginalUnchanged: false, sensitive: false, sensitiveAction: undefined, status: 'pending' })),
    assets: tpl.assets.map((a) => ({ ...a, locked: false, action: 'keep_original' })),
  };
  const { updatedTemplate, lockedSectionsCount } = applyUniversityManifestToTemplate(unlockedTpl, reparsed[0]);
  assert.equal(lockedSectionsCount, 1);
  assert.equal(updatedTemplate.sections[0].keepOriginalUnchanged, true);
  assert.equal(updatedTemplate.sections[1].keepOriginalUnchanged, false);
  assert.equal(updatedTemplate.units[0].locked, true);
  assert.equal(updatedTemplate.assets[0].locked, true);

  assert.throws(() => parseManifestPackJson('{"manifests":[]}'), /No valid university manifests/i);
});

test('buildSupervisorReviewHtml escapes untrusted HTML, omits scripts, and includes diffs and sign-off', () => {
  const tpl: TemplateDocument = {
    id: 't-sup',
    fileName: '<img src=x onerror=alert(1)>.docx',
    format: 'docx',
    fileSizeBytes: 100,
    pageCount: 1,
    units: [
      { id: 'u1', sourceFile: 'word/document.xml', pageNumber: 1, sectionId: 's1', kind: 'paragraph', text: 'Original baseline wording.', wordCount: 3, locked: false },
    ],
    sections: [
      { id: 's1', title: 'Introduction <script>evil()</script>', kind: 'chapter', pageStart: 1, pageEnd: 1, unitIds: ['u1'], wordCount: 3, status: 'done' },
    ],
    tables: [],
    assets: [],
    quickDetectedNames: [],
    headerPreview: [],
    footerPreview: [],
    uploadedAt: new Date().toISOString(),
  };

  const html = buildSupervisorReviewHtml({
    template: tpl,
    topic: { title: 'Study <b>Title</b> <script>x</script>', notes: '', citationStyle: 'APA' },
    manifest: null,
    evidenceCards: [],
    rewrittenTexts: { u1: 'Adapted <script>alert(2)</script> wording.' },
    audit: null,
    similarity: null,
    citationSync: null,
    bibliography: null,
    includeAiDisclosure: true,
  });

  assert.ok(!/<script[\s>]/i.test(html));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;.docx'));
  assert.ok(html.includes('<del>'));
  assert.ok(html.includes('<ins>'));
  assert.ok(html.includes('Supervisor Sign-Off'));
});

test('parseExternalSimilarityReportText parses Turnitin and Copyleaks summaries and supervisor HTML escapes them', () => {
  const turnitinText = `
    Turnitin Originality Report
    Submission ID: trn:oid:::1:293847
    Submission Date: 2026-12-18
    Word Count: 12,450
    Similarity Index 11%
    Internet Sources 7%
    Publications 5%
    Student Papers 2%
    Exclude quotes: On
    Exclude bibliography: On
    Exclude matches: 5 words
  `;
  const trn = parseExternalSimilarityReportText(turnitinText, 'thesis_turnitin.pdf');
  assert.ok(trn);
  assert.equal(trn.provider, 'turnitin');
  assert.equal(trn.overallSimilarityPercent, 11);
  assert.equal(trn.internetPercent, 7);
  assert.equal(trn.publicationsPercent, 5);
  assert.equal(trn.studentPapersPercent, 2);
  assert.equal(trn.reportId, 'trn:oid:::1:293847');
  assert.equal(trn.reportDate, '2026-12-18');
  assert.equal(trn.wordCount, 12450);
  assert.equal(trn.excludedQuotes, true);
  assert.equal(trn.excludedBibliography, true);
  assert.equal(trn.excludedSmallMatches, true);
  assert.equal(classifySimilarityThreshold(trn.overallSimilarityPercent), 'low');

  const copyleaksText = `
    Copyleaks Similarity Report
    Scan ID: cl-998811
    Identical: 4.5%
    Minor Changes: 3.0%
    Related Meaning: 8.5%
  `;
  const cl = parseExternalSimilarityReportText(copyleaksText, 'report.pdf');
  assert.ok(cl);
  assert.equal(cl.provider, 'copyleaks');
  assert.equal(cl.overallSimilarityPercent, 16);
  assert.equal(cl.reportId, 'cl-998811');
  assert.equal(classifySimilarityThreshold(cl.overallSimilarityPercent), 'moderate');
  assert.equal(classifySimilarityThreshold(28), 'high');

  assert.equal(parseExternalSimilarityReportText('No percentage here at all', 'blank.txt'), null);

  const html = buildSupervisorReviewHtml({
    template: {
      id: 't-ext',
      fileName: 'draft.docx',
      format: 'docx',
      fileSizeBytes: 100,
      pageCount: 1,
      units: [],
      sections: [],
      tables: [],
      assets: [],
      quickDetectedNames: [],
      headerPreview: [],
      footerPreview: [],
      uploadedAt: new Date().toISOString(),
    },
    topic: { title: 'Test Study', notes: '', citationStyle: 'APA' },
    manifest: null,
    evidenceCards: [],
    rewrittenTexts: {},
    audit: null,
    similarity: null,
    externalSimilarityReport: {
      ...cl,
      topSourceNote: '<script>alert(9)</script>Journal A',
    },
    citationSync: null,
    bibliography: null,
    includeAiDisclosure: false,
  });
  assert.ok(html.includes('External Report (Copyleaks)'));
  assert.ok(html.includes('16.0%'));
  assert.ok(html.includes('&lt;script&gt;alert(9)&lt;/script&gt;Journal A'));
});

test('exportLosslessDocxBlob round-trips rewritten text, locked sections, byte-identical media/styles, scrubbed metadata, bibliography, and AI disclosure', async () => {
  const mediaBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 7, 14, 21, 28, 35]);
  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="ThesisBody"/></w:styles>';
  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Institutional Ethics Committee Approval Certificate</w:t></w:r></w:p>
    <w:p><w:r><w:t>Approved by Dr. Kavitha Rao for original archival protocol.</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter 1: Introduction</w:t></w:r></w:p>
    <w:p><w:r><w:t>Old baseline paragraph discussing pediatric myopia.</w:t></w:r></w:p>
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>
  </w:body>
</w:document>`;
  const coreXml =
    '<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties><dc:creator>Hidden Previous Author</dc:creator><dc:title>Secret Old Thesis</dc:title></cp:coreProperties>';

  const zip = new JSZip();
  zip.file('word/media/college_emblem.png', mediaBytes);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/document.xml', docXml);
  zip.file('docProps/core.xml', coreXml);

  const rawBuf = await zip.generateAsync({ type: 'arraybuffer' });
  const parsedTpl = await parseDocxArrayBuffer(rawBuf, 'thesis_template.docx');

  assert.equal(parsedTpl.metadataScrub?.scrubbed, true);
  assert.ok(parsedTpl.units.length >= 4);

  const introUnit = parsedTpl.units.find((u) => u.text.includes('pediatric myopia'));
  const ethicsUnit = parsedTpl.units.find((u) => u.text.includes('Dr. Kavitha Rao'));
  assert.ok(introUnit);
  assert.ok(ethicsUnit);

  const cards: EvidenceCard[] = [
    {
      id: 'ev-rt-1',
      keyFact: 'Ergonomic seating cuts cervical strain by 32%',
      authorYear: 'Nair et al., 2025',
      journalOrSource: 'Occupational Health Journal',
      citationText: 'Nair, A. (2025). Ergonomic seating cuts cervical strain. Occupational Health Journal.',
      doi: '10.1000/ohj.2025',
      sourceType: 'crossref',
      verificationStatus: 'crossref_verified',
      included: true,
      verified: true,
    },
  ];
  const bib = buildFormattedBibliography(cards, 'APA');
  const disclosure = buildAiDisclosureAppendix(
    parsedTpl,
    null,
    cards,
    { title: 'Workplace Ergonomics Study', notes: '', citationStyle: 'APA' },
    { [introUnit.id]: 'Updated paragraph evaluating workplace ergonomics and posture breaks.' }
  );

  const exportedBlob = await exportLosslessDocxBlob(
    parsedTpl,
    {
      [introUnit.id]: 'Updated paragraph evaluating workplace ergonomics and posture breaks.',
      // Attempt to overwrite locked ethics unit — exporter respects unit.locked
      [ethicsUnit.id]: 'SHOULD NOT REPLACE LOCKED CERTIFICATE',
    },
    { replaceHeaderFooter: true, bibliography: bib, aiDisclosure: disclosure }
  );

  const exportedBuf = await exportedBlob.arrayBuffer();
  const outZip = await JSZip.loadAsync(exportedBuf);

  assert.deepEqual(await outZip.file('word/media/college_emblem.png')!.async('uint8array'), mediaBytes);
  assert.equal(await outZip.file('word/styles.xml')!.async('string'), stylesXml);

  const outCore = await outZip.file('docProps/core.xml')!.async('string');
  assert.ok(!outCore.includes('Hidden Previous Author'));
  assert.ok(!outCore.includes('Secret Old Thesis'));

  const outDoc = await outZip.file('word/document.xml')!.async('string');
  assert.ok(outDoc.includes('Updated paragraph evaluating workplace ergonomics and posture breaks.'));
  assert.ok(!outDoc.includes('pediatric myopia'));
  assert.ok(outDoc.includes('Approved by Dr. Kavitha Rao for original archival protocol.'));
  assert.ok(!outDoc.includes('SHOULD NOT REPLACE LOCKED CERTIFICATE'));

  const bibIdx = outDoc.indexOf('References (APA)');
  const discIdx = outDoc.indexOf('Appendix: Statement of AI Assistance');
  const sectIdx = outDoc.indexOf('<w:sectPr>');
  assert.ok(bibIdx > -1);
  assert.ok(discIdx > bibIdx);
  assert.ok(sectIdx > discIdx);
});

test('auditDocument handles regex metacharacters, padded terms, case-insensitivity, and word boundaries', () => {
  const xmlUnits = parseWordXmlPart(
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter 1: Analysis</w:t></w:r></w:p>
      <w:p><w:r><w:t>Cases include MYOPIA and C++ and (p&lt;0.05) appeared verbatim.</w:t></w:r></w:p>
      <w:p><w:r><w:t>Decoys only: hypermyopia and myopias should never trigger.</w:t></w:r></w:p>
    </w:body></w:document>`,
    'word/document.xml',
    'document',
    'doc'
  );
  const sections = buildSectionsFromUnits(xmlUnits.units);
  const tpl: TemplateDocument = {
    id: 't-regex',
    fileName: 'regex.docx',
    format: 'docx',
    fileSizeBytes: 120,
    pageCount: 1,
    units: xmlUnits.units,
    sections,
    tables: [],
    assets: [],
    quickDetectedNames: [],
    headerPreview: [],
    footerPreview: [],
    uploadedAt: new Date().toISOString(),
  };
  const manifest: PreservationManifest = {
    oldTopicSummary: 'Edge case terms',
    bannedTerms: [
      { id: 'b1', term: '  myopia  ', category: 'keyword', active: true },
      { id: 'b2', term: 'C++', category: 'keyword', active: true },
      { id: 'b3', term: '(p<0.05)', category: 'keyword', active: true },
    ],
    lockedEntities: [],
    placeholdersNeeded: [],
    keepExactNamesLocked: true,
    generatedAt: new Date().toISOString(),
    sourceModel: 'test',
  };

  const result = auditDocument(tpl, manifest, {}, []);
  const myopiaHits = result.leakages.filter((l) => l.term.trim() === 'myopia');
  const cppHits = result.leakages.filter((l) => l.term === 'C++');
  const pvalHits = result.leakages.filter((l) => l.term === '(p<0.05)');

  assert.equal(myopiaHits.length, 1); // matches MYOPIA unit only; ignores hypermyopia & myopias unit
  assert.ok(myopiaHits[0].snippet.includes('MYOPIA'));
  assert.equal(cppHits.length, 1);
  assert.equal(pvalHits.length, 1);
});

test('serverGuards sliding-window rate limiter and payload validators enforce limits cleanly', () => {
  const limiter = createRateLimiter({ windowMs: 10_000, maxRequests: 2 });
  assert.deepEqual(limiter.check('1.2.3.4', 1000), { allowed: true, remaining: 1, retryAfterSec: 0 });
  assert.deepEqual(limiter.check('1.2.3.4', 2000), { allowed: true, remaining: 0, retryAfterSec: 0 });

  const blocked = limiter.check('1.2.3.4', 3000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterSec >= 1);

  // Separate IP stays unaffected
  assert.equal(limiter.check('5.6.7.8', 3000).allowed, true);
  // Window expires for first IP
  assert.equal(limiter.check('1.2.3.4', 12_000).allowed, true);
  limiter.reset();
  assert.equal(limiter.check('1.2.3.4', 12_001).remaining, 1);

  // Payload validators
  assert.equal(validateManifestPayload({ sampleUnits: [] }).ok, false);
  assert.equal(
    validateManifestPayload({
      sampleUnits: Array.from({ length: 201 }, (_, i) => ({ id: `u${i}`, text: 'hello' })),
    }).ok,
    false
  );
  assert.equal(
    validateManifestPayload({
      sampleUnits: [{ id: 'u1', kind: 'paragraph', page: 1, sectionId: 's1', text: 'Valid template line' }],
    }).ok,
    true
  );

  assert.equal(
    validateGroundingPayload({
      references: Array.from({ length: 21 }, () => ({ name: 'a.pdf', text: 'x' })),
    }).ok,
    false
  );

  assert.equal(validateRewritePayload({ units: [] }).ok, false);
  assert.equal(
    validateRewritePayload({
      units: Array.from({ length: 41 }, (_, i) => ({ id: `u${i}`, text: 't' })),
    }).ok,
    false
  );
  assert.equal(
    validateRewritePayload({
      units: [{ id: 'u1', kind: 'paragraph', wordCount: 5, text: 'Rewrite me cleanly.' }],
      lockedEntities: ['State University'],
      bannedTerms: ['myopia'],
    }).ok,
    true
  );

  assert.equal(
    validateFixLeakagePayload({
      items: Array.from({ length: 61 }, (_, i) => ({ unitId: `u${i}`, leakedTerms: ['a'], currentText: 'b' })),
    }).ok,
    false
  );

  assert.equal(validateParaphrasePayload({ currentText: 'hi' }).ok, false);
  assert.equal(validateParaphrasePayload({ currentText: 'a'.repeat(10_001) }).ok, false);
  assert.equal(
    validateParaphrasePayload({
      currentText: 'This is a valid scholarly sentence ready to be paraphrased.',
      matchedPhrases: ['valid scholarly sentence'],
    }).ok,
    true
  );
});

test('verifyUnitPrecision detects ungrounded numbers, dropped entities, citations, placeholders, script loss, and ±10% drift', () => {
  const evidenceCards: EvidenceCard[] = [
    {
      id: 'ev-1',
      keyFact: 'Regular micro-breaks reduced reported eye strain by 32% in a cohort of n = 240 adults.',
      sampleOrStat: '32%, n=240, p<0.05',
      authorYear: 'Kumar, 2024',
      journalOrSource: 'J Ergonomics',
      citationText: 'Kumar, R. (2024). J Ergonomics.',
      sourceType: 'pubmed',
      verificationStatus: 'pubmed_verified',
      included: true,
      verified: true,
    },
  ];
  const lockedEntities = [
    { id: 'le-1', value: 'Anna University', category: 'university' as const, locked: true },
  ];

  // Clean unit grounded in Evidence Card and within ±10% word count
  const origClean =
    'A prior survey at Anna University evaluated ergonomic habits across campus departments and documented moderate visual fatigue among students during exams.';
  const rewrittenClean =
    'A study at Anna University evaluated micro-break habits (Kumar, 2024) showing 32% lower strain across n=240 adults (p<0.05) during campus sessions.';
  const cleanRes = verifyUnitPrecision(
    {
      id: 'u-clean',
      sourceFile: 'word/document.xml',
      pageNumber: 3,
      sectionId: 'sec-1',
      kind: 'paragraph',
      text: origClean,
      wordCount: origClean.split(/\s+/).length,
    },
    rewrittenClean,
    { lockedEntities, evidenceCards, references: [], isLockedOrKeptOriginal: false }
  );
  assert.equal(cleanRes.status, 'verified');
  assert.equal(cleanRes.flags.length, 0);
  assert.ok(cleanRes.groundedNumbers.includes('32%'));
  assert.ok(cleanRes.verifiedCitations.includes('(Kumar, 2024)'));

  // Flagged unit: dropped locked entity, ungrounded 78% and 2029, unverified citation, placeholder, and >10% length drift
  const flaggedRes = verifyUnitPrecision(
    {
      id: 'u-flag',
      sourceFile: 'word/document.xml',
      pageNumber: 4,
      sectionId: 'sec-1',
      kind: 'paragraph',
      text: origClean,
      wordCount: origClean.split(/\s+/).length,
    },
    'Unverified data shows 78% improvement in 2029 (Ghost, 2023) [Insert your verified data].',
    { lockedEntities, evidenceCards, references: [], isLockedOrKeptOriginal: false }
  );
  assert.equal(flaggedRes.status, 'flagged');
  const kinds = flaggedRes.flags.map((f) => f.kind);
  assert.ok(kinds.includes('placeholder'));
  assert.ok(kinds.includes('dropped_entity'));
  assert.ok(kinds.includes('ungrounded_number'));
  assert.ok(kinds.includes('unverified_citation'));
  assert.ok(kinds.includes('length_drift'));
  assert.ok(flaggedRes.ungroundedNumbers.includes('78%'));
  assert.ok(flaggedRes.ungroundedNumbers.includes('2029'));

  // Tiny heading (< 8 words) skips length drift
  const headingRes = verifyUnitPrecision(
    {
      id: 'u-head',
      sourceFile: 'word/document.xml',
      pageNumber: 1,
      sectionId: 'sec-1',
      kind: 'heading',
      text: 'Literature Review',
      wordCount: 2,
    },
    'Comprehensive Review of Recent Empirical Literature',
    { lockedEntities, evidenceCards, references: [], isLockedOrKeptOriginal: false }
  );
  assert.equal(headingRes.status, 'verified');

  // userDataNote grounds local statistics
  const localNoteRes = verifyUnitPrecision(
    {
      id: 'u-note',
      sourceFile: 'word/document.xml',
      pageNumber: 5,
      sectionId: 'sec-1',
      kind: 'paragraph',
      text: 'Survey participants reported baseline workplace outcomes across selected teams during the term.',
      wordCount: 12,
    },
    'Exactly 64% of the 150 participants reported improved workplace outcomes during the semester.',
    {
      lockedEntities,
      evidenceCards,
      references: [],
      userDataNote: 'Final sample 150 participants; 64% improved.',
      isLockedOrKeptOriginal: false,
    }
  );
  assert.equal(localNoteRes.ungroundedNumbers.length, 0);

  // Script loss check catches Tamil/Malayalam stripped during rewrite
  const tamilRes = verifyUnitPrecision(
    {
      id: 'u-ta',
      sourceFile: 'word/document.xml',
      pageNumber: 9,
      sectionId: 'sec-ta',
      kind: 'paragraph',
      text: 'கிட்டப்பார்வை மற்றும் கண் சோர்வு ஆய்வு',
      wordCount: 5,
      scriptHint: 'Tamil',
    },
    'Myopia and eye strain study translated to English only',
    { lockedEntities, evidenceCards, references: [], isLockedOrKeptOriginal: false }
  );
  assert.equal(tamilRes.status, 'flagged');
  assert.ok(tamilRes.flags.some((f) => f.kind === 'script_lost'));

  // Document summary aggregates per-section verified/flagged counts
  const doc: TemplateDocument = {
    id: 't-prec',
    fileName: 'thesis.docx',
    format: 'docx',
    fileSizeBytes: 512,
    pageCount: 2,
    units: [
      {
        id: 'u1',
        sourceFile: 'word/document.xml',
        pageNumber: 1,
        sectionId: 'sec-a',
        kind: 'paragraph',
        text: origClean,
        wordCount: origClean.split(/\s+/).length,
      },
      {
        id: 'u2',
        sourceFile: 'word/document.xml',
        pageNumber: 2,
        sectionId: 'sec-a',
        kind: 'paragraph',
        text: origClean,
        wordCount: origClean.split(/\s+/).length,
      },
      {
        id: 'u3',
        sourceFile: 'word/document.xml',
        pageNumber: 2,
        sectionId: 'sec-lock',
        kind: 'paragraph',
        text: 'Official signed certificate.',
        wordCount: 3,
      },
    ],
    sections: [
      { id: 'sec-a', title: 'Chapter 1', kind: 'chapter', pageStart: 1, pageEnd: 2, unitIds: ['u1', 'u2'], wordCount: 40, status: 'done' },
      { id: 'sec-lock', title: 'Certificate', kind: 'certificate_or_approval', pageStart: 2, pageEnd: 2, unitIds: ['u3'], wordCount: 3, sensitive: true, sensitiveAction: 'keep_original', keepOriginalUnchanged: true, status: 'skipped' },
    ],
    tables: [],
    assets: [],
    quickDetectedNames: [],
    headerPreview: [],
    footerPreview: [],
    uploadedAt: new Date().toISOString(),
  };

  const summary = verifyDocumentPrecision(
    doc,
    {
      oldTopicSummary: 'old',
      bannedTerms: [],
      lockedEntities,
      placeholdersNeeded: [],
      keepExactNamesLocked: true,
      generatedAt: new Date().toISOString(),
      sourceModel: 'test',
    },
    {
      u1: rewrittenClean,
      u2: 'Fabricated 99% statistic in 2031 (Fake, 2022).',
      u3: 'Should stay ignored because section is locked.',
    },
    evidenceCards,
    []
  );
  assert.equal(summary.verifiedCount, 1);
  assert.equal(summary.flaggedCount, 1);
  assert.equal(summary.keptOriginalCount, 1);
  assert.equal(summary.bySection['sec-a'].verified, 1);
  assert.equal(summary.bySection['sec-a'].flagged, 1);
  assert.deepEqual(summary.flaggedUnitIds, ['u2']);
});

test('annotateDiffText preserves exact text while tagging locked entities, figures, and citations', () => {
  const sample = 'Anna University reported 32% (Kumar, 2024) versus 99% (Ghost, 2022).';
  const segs = annotateDiffText(sample, {
    lockedEntities: ['Anna University'],
    groundedNumbers: ['32%'],
    ungroundedNumbers: ['99%'],
    verifiedCitations: ['(Kumar, 2024)'],
    unverifiedCitations: ['(Ghost, 2022)'],
  });
  assert.equal(segs.map((s) => s.value).join(''), sample);
  assert.ok(segs.some((s) => s.kind === 'locked_entity' && s.value === 'Anna University'));
  assert.ok(segs.some((s) => s.kind === 'number' && s.value === '32%'));
  assert.ok(segs.some((s) => s.kind === 'ungrounded_number' && s.value === '99%'));
  assert.ok(segs.some((s) => s.kind === 'citation' && s.value === '(Kumar, 2024)'));
  assert.ok(segs.some((s) => s.kind === 'unverified_citation' && s.value === '(Ghost, 2022)'));
});

test('buildSectionsFromUnits auto-locks Tamil and Malayalam sections unchanged by default', () => {
  const sections = buildSectionsFromUnits([
    {
      id: 'h0',
      sourceFile: 'word/document.xml',
      pageNumber: 1,
      sectionId: '',
      kind: 'heading',
      headingLevel: 1,
      text: 'Appendix A: Tamil Questionnaire',
      wordCount: 4,
    },
    {
      id: 't1',
      sourceFile: 'word/document.xml',
      pageNumber: 1,
      sectionId: '',
      kind: 'paragraph',
      text: 'உங்கள் பெயர் என்ன?',
      wordCount: 3,
      scriptHint: 'Tamil',
    },
    {
      id: 'h1',
      sourceFile: 'word/document.xml',
      pageNumber: 2,
      sectionId: '',
      kind: 'heading',
      headingLevel: 1,
      text: 'Appendix B: Malayalam Form',
      wordCount: 4,
    },
    {
      id: 'm1',
      sourceFile: 'word/document.xml',
      pageNumber: 2,
      sectionId: '',
      kind: 'paragraph',
      text: 'നിങ്ങളുടെ അഭിപ്രായം എഴുതുക',
      wordCount: 3,
      scriptHint: 'Malayalam',
    },
  ]);

  assert.equal(sections.length, 2);
  assert.equal(sections[0].kind, 'appendix_multilingual');
  assert.equal(sections[0].sensitive, true);
  assert.equal(sections[0].sensitiveAction, 'keep_original');
  assert.equal(sections[0].keepOriginalUnchanged, true);
  assert.ok(sections[0].sensitiveReason?.includes('Tamil'));

  assert.equal(sections[1].kind, 'appendix_multilingual');
  assert.equal(sections[1].sensitive, true);
  assert.equal(sections[1].sensitiveAction, 'keep_original');
  assert.equal(sections[1].keepOriginalUnchanged, true);
  assert.ok(sections[1].sensitiveReason?.includes('Malayalam'));
});

test('isLexicalUnit and buildRewriteBatches skip numeric cells and respect unit and character limits', () => {
  assert.equal(isLexicalUnit('42.8%'), false);
  assert.equal(isLexicalUnit('2026 — 12'), false);
  assert.equal(isLexicalUnit('Sample n = 45'), true);
  assert.equal(isLexicalUnit('கிட்டப்பார்வை'), true);

  const shortUnits = Array.from({ length: 25 }, (_, i) => ({ id: `u${i}`, text: 'Short text unit' }));
  assert.equal(buildRewriteBatches(shortUnits).length, 1);
  const packedShort = buildRewriteBatches(shortUnits, 20, 12_000);
  assert.equal(packedShort.length, 2);
  assert.equal(packedShort[0].length, 20);
  assert.equal(packedShort[1].length, 5);

  const longUnits = [
    { id: 'l1', text: 'a'.repeat(7000) },
    { id: 'l2', text: 'b'.repeat(7000) },
  ];
  const packedLong = buildRewriteBatches(longUnits, 20, 12_000);
  assert.equal(packedLong.length, 2);
});

test('inspectDocumentFormatCompliance audits DOCX layout & typography without mutating styles', async () => {
  const stylesXmlCompliant = `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
    <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
      <w:rPr><w:rFonts w:ascii="Times New Roman"/><w:sz w:val="24"/></w:rPr>
      <w:pPr><w:spacing w:line="360" w:lineRule="auto"/><w:jc w:val="both"/></w:pPr>
    </w:style>
  </w:styles>`;
  const docXmlCompliant = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter 1: Introduction</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="both"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Times New Roman"/><w:sz w:val="24"/></w:rPr><w:t>Formal thesis body paragraph.</w:t></w:r></w:p>
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="2160"/></w:sectPr>
  </w:body></w:document>`;

  const compliantZip = new JSZip();
  compliantZip.file('[Content_Types].xml', '<Types/>');
  compliantZip.file('word/styles.xml', stylesXmlCompliant);
  compliantZip.file('word/document.xml', docXmlCompliant);
  const compliantBuf = await compliantZip.generateAsync({ type: 'arraybuffer' });
  const parsedCompliant = await parseDocxArrayBuffer(compliantBuf, 'anna_compliant.docx');

  assert.equal(parsedCompliant.rawXmlEntries?.['word/styles.xml'], stylesXmlCompliant);
  const okReport = inspectDocumentFormatCompliance(parsedCompliant, 'anna_univ');
  assert.equal(okReport.mismatchCount, 0);
  assert.ok(okReport.passCount >= 6);

  // Lossless export keeps styles.xml byte-for-byte untouched
  const exportedBlob = await exportLosslessDocxBlob(parsedCompliant, {
    [parsedCompliant.units[1].id]: 'Updated thesis body paragraph.',
  });
  const checkZip = await JSZip.loadAsync(await exportedBlob.arrayBuffer());
  assert.equal(await checkZip.file('word/styles.xml')!.async('string'), stylesXmlCompliant);

  // Mismatched US Letter / Calibri 11pt / 1.0x single spacing / 1.0" left margin against Anna Univ
  const docXmlMismatch = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter 1</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="left"/><w:spacing w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Calibri"/><w:sz w:val="22"/></w:rPr><w:t>Body text.</w:t></w:r></w:p>
    <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body></w:document>`;
  const mismatchZip = new JSZip();
  mismatchZip.file('word/document.xml', docXmlMismatch);
  const parsedMismatch = await parseDocxArrayBuffer(
    await mismatchZip.generateAsync({ type: 'arraybuffer' }),
    'mismatch.docx'
  );
  const badReport = inspectDocumentFormatCompliance(parsedMismatch, 'anna_univ');
  assert.equal(badReport.mismatchCount, 6);
  const mismatchedIds = new Set(badReport.checks.filter((c) => c.status === 'mismatch').map((c) => c.id));
  assert.ok(mismatchedIds.has('page-size'));
  assert.ok(mismatchedIds.has('margins'));
  assert.ok(mismatchedIds.has('font-family'));
  assert.ok(mismatchedIds.has('font-size'));
  assert.ok(mismatchedIds.has('line-spacing'));
  assert.ok(mismatchedIds.has('alignment'));
});

test('BUILT_IN_UNIVERSITY_MANIFESTS includes Anna Univ, SRM/VIT, and Medical INC/MGR presets', () => {
  const ids = new Set(BUILT_IN_UNIVERSITY_MANIFESTS.map((m) => m.id));
  assert.ok(ids.has('builtin-anna-univ'));
  assert.ok(ids.has('builtin-srm-vit'));
  assert.ok(ids.has('builtin-medical-mgr-inc'));
});

test('selectRelevantPromptContext trims bloat while keeping matched entities, banned terms, and top evidence', () => {
  const units = [
    {
      id: 'u1',
      text: 'This chapter evaluates pediatric myopia screening at Anna University Clinics across 25 academic programs and clinics.',
      wordCount: 16,
    },
  ];
  const lockedEntities = [
    'Anna University',
    ...Array.from({ length: 24 }, (_, i) => `Unrelated Institute ${i + 1}`),
  ];
  const bannedTerms = [
    ...Array.from({ length: 20 }, (_, i) => `unrelated_kw_${i + 1}`),
    'myopia',
  ];
  const evidenceCards = Array.from({ length: 12 }, (_, i) => ({
    id: `ev-${i}`,
    keyFact: i === 10 ? 'Ergonomic seating and myopia screening outcomes in clinics' : `Unrelated study ${i}`,
    sampleOrStat: '34%',
    authorYear: `Author${i}, 2024`,
    journalOrSource: 'Journal',
    citationText: `Author${i} (2024)`,
    included: true,
    verified: i === 10,
  }));

  const pruned = selectRelevantPromptContext({
    units: [
      {
        id: 'u1',
        text: 'This detailed background paragraph reviews pediatric myopia screening at Anna University Clinics across multiple departments and clinical settings today.',
        wordCount: 21,
      },
    ],
    lockedEntities,
    bannedTerms,
    evidenceCards,
    sectionKind: 'chapter',
  });

  assert.ok(pruned.relevantLockedEntities.includes('Anna University'));
  assert.ok(pruned.relevantLockedEntities.length <= 16);
  assert.ok(pruned.relevantBannedTerms.includes('myopia'));
  assert.ok(pruned.relevantBannedTerms.length <= 20);
  assert.equal(pruned.relevantEvidenceCards.length, 8);
  assert.equal(pruned.relevantEvidenceCards[0].id, 'ev-10');

  const frontMatter = selectRelevantPromptContext({
    units,
    lockedEntities,
    bannedTerms,
    evidenceCards,
    sectionKind: 'front_matter',
  });
  assert.equal(frontMatter.relevantEvidenceCards.length, 0);
});

test('findBatchUnitRepairTargets flags dropped entities, leaked terms, and ungrounded stats only on failing units', () => {
  const units = [
    {
      id: 'u-good',
      kind: 'paragraph',
      wordCount: 10,
      text: 'St. Xavier College surveyed adolescents on digital eye strain.',
    },
    {
      id: 'u-bad',
      kind: 'paragraph',
      wordCount: 10,
      text: 'Anna University analyzed myopia prevalence among high school students.',
    },
  ];
  const replacements = {
    'u-good': 'St. Xavier College examined ergonomics and neck pain among adults.',
    'u-bad': 'A campus clinic reduced myopia discomfort by 87% across groups (Fake, 2025).',
  };

  const res = findBatchUnitRepairTargets({
    units,
    replacements,
    lockedEntities: ['St. Xavier College', 'Anna University'],
    bannedTerms: ['myopia'],
    evidenceCards: [],
    sectionKind: 'chapter',
    rewriteMode: 'rewrite',
  });

  assert.equal(res.scoreByUnitId['u-good'], 0);
  assert.equal(res.targets.length, 1);
  assert.equal(res.targets[0].id, 'u-bad');
  assert.ok(res.targets[0].issues.some((s) => s.includes('Anna University')));
  assert.ok(res.targets[0].issues.some((s) => s.includes('myopia')));
  assert.ok(res.targets[0].issues.some((s) => s.includes('87%')));
});

test('packSectionsIntoRewriteJobs merges compact editable sections while isolating locked, primary, and large chapters', () => {
  const makeUnit = (id: string, sectionId: string) => ({
    id,
    sourceFile: 'word/document.xml',
    pageNumber: 1,
    sectionId,
    kind: 'paragraph' as const,
    text: 'Sample academic body paragraph explaining study background and setting.',
    wordCount: 9,
  });

  const s1Units = [makeUnit('u1', 's1'), makeUnit('u2', 's1')];
  const s2Units = [makeUnit('u3', 's2'), makeUnit('u4', 's2'), makeUnit('u5', 's2')];
  const sLockUnits = [makeUnit('u6', 's-lock')];
  const sPrimUnits = [makeUnit('u7', 's-prim')];
  const sBigUnits = Array.from({ length: 18 }, (_, i) => makeUnit(`ub-${i}`, 's-big'));

  const jobs = packSectionsIntoRewriteJobs(
    [
      { id: 's1', title: 'Abstract', kind: 'abstract', pageStart: 1, pageEnd: 1, unitIds: s1Units.map((u) => u.id), wordCount: 18, status: 'pending' },
      { id: 's2', title: 'Need for Study', kind: 'general', pageStart: 2, pageEnd: 2, unitIds: s2Units.map((u) => u.id), wordCount: 27, status: 'pending' },
      { id: 's-lock', title: 'Ethics Certificate', kind: 'certificate_or_approval', pageStart: 3, pageEnd: 3, unitIds: ['u6'], wordCount: 9, sensitive: true, sensitiveAction: 'keep_original', keepOriginalUnchanged: true, status: 'pending' },
      { id: 's-prim', title: 'Results', kind: 'results_primary_data', pageStart: 4, pageEnd: 4, unitIds: ['u7'], wordCount: 9, sensitive: true, sensitiveAction: 'replace_placeholder', status: 'pending' },
      { id: 's-big', title: 'Literature Review', kind: 'chapter', pageStart: 5, pageEnd: 12, unitIds: sBigUnits.map((u) => u.id), wordCount: 162, status: 'pending' },
    ],
    [...s1Units, ...s2Units, ...sLockUnits, ...sPrimUnits, ...sBigUnits],
    isLexicalUnit
  );

  assert.equal(jobs.length, 4);
  assert.equal(jobs[0].isMultiSection, true);
  assert.deepEqual(jobs[0].sectionIds, ['s1', 's2']);
  assert.equal(jobs[0].units.length, 5);
  assert.deepEqual(jobs[1].sectionIds, ['s-lock']);
  assert.deepEqual(jobs[2].sectionIds, ['s-prim']);
  assert.deepEqual(jobs[3].sectionIds, ['s-big']);
});

test('computeDocumentSummary and formatReadingTime compute accurate counts, deltas, and locked-unit handling', () => {
  assert.equal(formatReadingTime(0), '0 min');
  assert.equal(formatReadingTime(45), '< 1 min');
  assert.equal(formatReadingTime(200), '1 min');
  assert.equal(formatReadingTime(401), '3 min');
  assert.equal(formatReadingTime(12_000), '1 hr');
  assert.equal(formatReadingTime(13_000), '1 hr 5 min');

  const tpl = {
    units: [
      { id: 'u1', sourceFile: 'word/document.xml', pageNumber: 1, sectionId: 's1', kind: 'paragraph' as const, text: 'One two three four five.', wordCount: 5 },
      { id: 'u2', sourceFile: 'word/document.xml', pageNumber: 1, sectionId: 's1', kind: 'paragraph' as const, text: 'Alpha beta gamma delta.', wordCount: 4, locked: true },
      { id: 'u3', sourceFile: 'word/document.xml', pageNumber: 1, sectionId: 's1', kind: 'paragraph' as const, text: 'Original short note.', wordCount: 3 },
    ],
  };

  const untouched = computeDocumentSummary(tpl, {});
  assert.equal(untouched.totalWords, 12);
  assert.equal(untouched.originalWords, 12);
  assert.equal(untouched.wordDelta, 0);
  assert.equal(untouched.totalUnits, 3);
  assert.equal(untouched.modifiedUnits, 0);
  assert.equal(untouched.modifiedPercent, 0);
  assert.equal(untouched.estimatedReadingMinutes, 1);
  assert.equal(untouched.readingTimeLabel, '< 1 min');

  const edited = computeDocumentSummary(tpl, {
    u1: 'One two three four five six seven eight.', // +3 words, modified
    u2: 'Should be ignored because unit is locked.', // locked -> ignored
    u3: 'Original short note.', // identical -> not modified
  });
  assert.equal(edited.totalWords, 15);
  assert.equal(edited.originalWords, 12);
  assert.equal(edited.wordDelta, 3);
  assert.equal(edited.modifiedUnits, 1);
  assert.equal(edited.modifiedPercent, 33);
});

test('aiRouter ranks providers by smart health/latency, priority, cost, and round-robin', () => {
  const now = 1_000_000;
  const prefs = normalizeRoutingPreferences({
    strategy: 'smart',
    providerOrder: ['openai', 'gemini', 'groq', 'local'],
    disabledProviders: ['openrouter'],
  });
  assert.equal(prefs.providerOrder.length, ALL_PROVIDER_IDS.length);
  assert.equal(prefs.providerOrder[0], 'openai');

  // Health updates with EWMA and streak reset
  const slowOpenAi = updateProviderHealth(undefined, { ok: true, latencyMs: 3200, now });
  const fastGroq = updateProviderHealth(undefined, { ok: true, latencyMs: 260, now });
  const fasterGroq = updateProviderHealth(fastGroq, { ok: true, latencyMs: 300, now });
  assert.equal(fasterGroq.ewmaLatencyMs, 274);
  const coolingGemini = updateProviderHealth(undefined, {
    ok: false,
    err: new Error('429 rate limit exceeded'),
    now,
  });
  assert.ok(coolingGemini.cooldownUntil > now);
  const recoveredGemini = updateProviderHealth(coolingGemini, { ok: true, latencyMs: 500, now: now + 5000 });
  assert.equal(recoveredGemini.consecutiveFailures, 0);
  assert.equal(recoveredGemini.cooldownUntil, 0);

  // Smart skips cooling Gemini and prefers fast Groq over slow OpenAI
  const smartOrder = rankProvidersForRequest({
    configuredIds: ['openai', 'gemini', 'groq', 'openrouter'],
    healthById: { openai: slowOpenAi, groq: fasterGroq, gemini: coolingGemini },
    routing: prefs,
    now,
  });
  assert.deepEqual(smartOrder, ['groq', 'openai']);

  // Priority keeps user order (skipping disabled openrouter & cooling gemini)
  const priorityOrder = rankProvidersForRequest({
    configuredIds: ['openai', 'gemini', 'groq', 'openrouter'],
    healthById: { openai: slowOpenAi, groq: fasterGroq, gemini: coolingGemini },
    routing: { ...prefs, strategy: 'priority' },
    now,
  });
  assert.deepEqual(priorityOrder, ['openai', 'groq']);

  // Cost puts local ahead of gemini/groq/openai
  const costOrder = rankProvidersForRequest({
    configuredIds: ['openai', 'gemini', 'groq', 'local'],
    healthById: {},
    routing: { ...prefs, strategy: 'cost' },
    now,
  });
  assert.equal(costOrder[0], 'local');
  assert.equal(costOrder[costOrder.length - 1], 'openai');

  // Round-robin rotates cleanly
  const rr0 = rankProvidersForRequest({
    configuredIds: ['openai', 'gemini', 'groq'],
    healthById: {},
    routing: { ...prefs, strategy: 'round_robin' },
    roundRobinCursor: 1,
    now,
  });
  assert.deepEqual(rr0, ['gemini', 'groq', 'openai']);

  // Exponential cooldown backoff and helpers
  assert.ok(computeProviderCooldownMs('rate_limit', 2) > computeProviderCooldownMs('rate_limit', 1));
  assert.equal(computeProviderCooldownMs('bad_request', 3), 0);
  assert.equal(buildOpenAiChatUrl('http://localhost:11434'), 'http://localhost:11434/v1/chat/completions');
  assert.equal(buildOpenAiChatUrl('https://api.groq.com/openai/v1/'), 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(extractJsonText('Sure! ```json\n{"ok":true}\n```'), '{"ok":true}');
});

test('editControls enforces lock reasons, frozen phrases, editability stats, and bulk locks', () => {
  const policy = normalizeEditPolicy({
    allowedUnitKinds: { table_cell: false, heading: false },
    frozenPhrases: ['  Institutional Ethics Committee  ', ''],
  });
  assert.deepEqual(policy.frozenPhrases, ['Institutional Ethics Committee']);

  const secOpen: TemplateSection = {
    id: 's1',
    title: 'Chapter 1',
    kind: 'chapter',
    pageStart: 1,
    pageEnd: 1,
    unitIds: ['u1', 'u2', 'u3', 'u4', 'u5'],
    wordCount: 25,
    status: 'pending',
  };
  const secLocked = {
    ...secOpen,
    id: 's2',
    title: 'References',
    kind: 'references' as const,
    unitIds: ['u6'],
    keepOriginalUnchanged: true,
  };

  const units = [
    { id: 'u1', sourceFile: 'word/document.xml', pageNumber: 1, sectionId: 's1', kind: 'paragraph' as const, text: 'Editable body text.', wordCount: 3, locked: false },
    { id: 'u2', sourceFile: 'word/document.xml', pageNumber: 1, sectionId: 's1', kind: 'paragraph' as const, text: 'Manually locked.', wordCount: 2, locked: true },
    { id: 'u3', sourceFile: 'word/document.xml', pageNumber: 1, sectionId: 's1', kind: 'heading' as const, text: 'Section Heading', wordCount: 2, locked: false },
    { id: 'u4', sourceFile: 'word/document.xml', pageNumber: 1, sectionId: 's1', kind: 'table_cell' as const, text: '42.5%', wordCount: 1, locked: false },
    { id: 'u5', sourceFile: 'word/document.xml', pageNumber: 1, sectionId: 's1', kind: 'paragraph' as const, text: 'Approved by institutional ethics committee board.', wordCount: 6, locked: false },
    { id: 'u6', sourceFile: 'word/document.xml', pageNumber: 2, sectionId: 's2', kind: 'paragraph' as const, text: 'Smith (2024).', wordCount: 2, locked: false },
  ];

  assert.equal(isUnitEditable(units[0], secOpen, policy), true);
  assert.equal(getUnitLockReason(units[1], secOpen, policy), 'unit_locked');
  assert.equal(getUnitLockReason(units[2], secOpen, policy), 'kind_disabled');
  assert.equal(getUnitLockReason(units[3], secOpen, policy), 'kind_disabled');
  assert.equal(getUnitLockReason(units[4], secOpen, policy), 'frozen_phrase');
  assert.equal(getUnitLockReason(units[5], secLocked, policy), 'section_locked');

  const stats = computeEditabilityStats({ units, sections: [secOpen, secLocked] }, policy);
  assert.equal(stats.totalUnits, 6);
  assert.equal(stats.editableUnits, 1);
  assert.equal(stats.lockedUnits, 5);
  assert.equal(stats.editableSectionsCount, 1);

  const lockedRefs = applyBulkSectionLock([secOpen, { ...secLocked, keepOriginalUnchanged: false }], 'lock_references');
  assert.equal(lockedRefs[0].keepOriginalUnchanged, undefined);
  assert.equal(lockedRefs[1].keepOriginalUnchanged, true);

  const numsLocked = applyBulkUnitLockInSection(units, 's1', 'lock_numbers_only');
  assert.equal(numsLocked.find((u) => u.id === 'u4')?.locked, true);
  assert.equal(numsLocked.find((u) => u.id === 'u1')?.locked, false);
});

test('extractNumericTokens strips trailing punctuation and avoids overlapping percentage duplicates, and verifyDocumentPrecision respects editPolicy', () => {
  const tokens = extractNumericTokens('reporting 92.4% ergonomic strain (n = 450, p = 0.001) and 14.2;');
  assert.ok(tokens.includes('92.4%'));
  assert.ok(!tokens.includes('92.4'), 'Should not emit overlapping decimal when already part of 92.4%');
  assert.ok(tokens.some((t) => t.replace(/\s+/g, '') === 'n=450'), `Expected clean n=450 token, got ${JSON.stringify(tokens)}`);
  assert.ok(!tokens.some((t) => t.endsWith(',') || t.endsWith(';')));
  assert.ok(tokens.some((t) => t.replace(/\s+/g, '') === 'p=0.001'));
  assert.ok(tokens.includes('14.2'));

  const tpl: TemplateDocument = {
    id: 't-pol',
    fileName: 'pol.docx',
    format: 'docx',
    fileSizeBytes: 100,
    pageCount: 1,
    units: [
      { id: 'u-tbl', sourceFile: 'word/document.xml', pageNumber: 1, sectionId: 's1', kind: 'table_cell', text: '92.4%', wordCount: 1, locked: false },
      { id: 'u-par', sourceFile: 'word/document.xml', pageNumber: 1, sectionId: 's1', kind: 'paragraph', text: 'Baseline text.', wordCount: 2, locked: false },
    ],
    sections: [
      { id: 's1', title: 'Chapter 1', kind: 'chapter', pageStart: 1, pageEnd: 1, unitIds: ['u-tbl', 'u-par'], wordCount: 3, status: 'done' },
    ],
    tables: [],
    assets: [],
    quickDetectedNames: [],
    headerPreview: [],
    footerPreview: [],
    uploadedAt: new Date().toISOString(),
  };

  const lockTables = normalizeEditPolicy({ allowedUnitKinds: { table_cell: false } });
  const summary = verifyDocumentPrecision(
    tpl,
    null,
    { 'u-tbl': 'Reporting 92.4% ungrounded [99]', 'u-par': 'Still clean text.' },
    [],
    [],
    lockTables
  );
  assert.equal(summary.flaggedCount, 0);
});

test('auditDocument uses Unicode-aware word boundaries and extracts the regex-matched snippet', () => {
  const tpl: TemplateDocument = {
    id: 't-uni-audit',
    fileName: 'uni.docx',
    format: 'docx',
    fileSizeBytes: 100,
    pageCount: 1,
    units: [
      {
        id: 'u1',
        sourceFile: 'word/document.xml',
        pageNumber: 1,
        sectionId: 's1',
        kind: 'paragraph',
        text: 'General education research programs cover many broad campus initiatives across the entire region; later in the paragraph a standalone cat appeared.',
        wordCount: 20,
        locked: false,
      },
      {
        id: 'u2',
        sourceFile: 'word/document.xml',
        pageNumber: 1,
        sectionId: 's1',
        kind: 'paragraph',
        text: 'கிட்டப்பார்வை மற்றும் கண் சோர்வு ஆய்வு',
        wordCount: 5,
        locked: false,
      },
    ],
    sections: [
      {
        id: 's1',
        title: 'Chapter 1',
        kind: 'chapter',
        pageStart: 1,
        pageEnd: 1,
        unitIds: ['u1', 'u2'],
        wordCount: 25,
        status: 'done',
      },
    ],
    tables: [],
    assets: [],
    quickDetectedNames: [],
    headerPreview: [],
    footerPreview: [],
    uploadedAt: new Date().toISOString(),
  };

  const manifest: PreservationManifest = {
    oldTopicSummary: 'Boundary test',
    bannedTerms: [
      { id: 'b1', term: 'cat', category: 'keyword', active: true },
      { id: 'b2', term: 'கிட்டப்பார்வை', category: 'keyword', active: true },
    ],
    lockedEntities: [],
    placeholdersNeeded: [],
    keepExactNamesLocked: true,
    generatedAt: new Date().toISOString(),
    sourceModel: 'test',
  };

  const res = auditDocument(tpl, manifest, {});
  assert.equal(res.leakages.length, 2);
  const catLeak = res.leakages.find((l) => l.term === 'cat');
  assert.ok(catLeak);
  assert.ok(catLeak.snippet.includes('standalone cat appeared'), `Unexpected snippet: ${catLeak.snippet}`);
  assert.ok(!catLeak.snippet.includes('education'), `Snippet should not target substring in education: ${catLeak.snippet}`);
  const taLeak = res.leakages.find((l) => l.term === 'கிட்டப்பார்வை');
  assert.ok(taLeak);

  // Verify flexible whitespace, trailing +/# guard, and metacharacter escaping
  const edgeTpl: TemplateDocument = {
    ...tpl,
    id: 't-edge-audit',
    units: [
      {
        id: 'e1',
        sourceFile: 'word/document.xml',
        pageNumber: 1,
        sectionId: 's1',
        kind: 'paragraph',
        text: 'Reported eye\u00A0\u00A0strain in C++20 and C++ish only (decoy), plus $100+? and Dr. A. [2024] and Smith et al. (2018.',
        wordCount: 14,
        locked: false,
      },
      {
        id: 'e2',
        sourceFile: 'word/document.xml',
        pageNumber: 1,
        sectionId: 's1',
        kind: 'paragraph',
        text: 'Compiled cleanly in C++. Guided by Dr.   Meenakshi   Sundaram.',
        wordCount: 9,
        locked: false,
      },
    ],
  };
  const edgeRes = auditDocument(edgeTpl, {
    ...manifest,
    bannedTerms: [
      { id: 'w1', term: 'eye strain', category: 'keyword', active: true },
      { id: 'w2', term: 'C++', category: 'keyword', active: true },
      { id: 'w3', term: '$100+?', category: 'keyword', active: true },
      { id: 'w4', term: 'Dr. A. [2024]', category: 'keyword', active: true },
      { id: 'w5', term: 'Smith et al. (2018', category: 'keyword', active: true },
    ],
    lockedEntities: [
      { id: 'l1', value: 'Dr. Meenakshi Sundaram', category: 'person_guide', locked: true },
    ],
  }, {});
  const hits = edgeRes.leakages.map((l) => `${l.unitId}:${l.term}`).sort();
  assert.deepEqual(hits, [
    'e1:$100+?',
    'e1:Dr. A. [2024]',
    'e1:Smith et al. (2018',
    'e1:eye strain',
    'e2:C++',
  ]);
  assert.equal(edgeRes.entityChecks[0].present, true);
  assert.equal(edgeRes.entityChecks[0].occurrencesOriginal, 1);
});







