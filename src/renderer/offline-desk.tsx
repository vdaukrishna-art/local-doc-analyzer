import './index.css';
import './offline-desk.css';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { MAX_PDF_SIZE_BYTES } from '../shared/constants';
import { PDF_FORMAT } from '../shared/document-formats';
import type { DeskStatus, DictionaryResult, OfflineDeskAPI } from '../shared/offline-desk';
import { PdfViewer } from './components/PdfViewer';
import { formatUnitLabel } from './lib/citation';
import { parsePdf } from './lib/pdf-parser';
import { useAppStore } from './lib/store';
import { definitionTerm, evidencePrompt, extractClaims, isOverviewQuestion, selectEvidence, selectOverviewEvidence,
  sourceExcerpts, verificationPrompt, verifiedClaims } from './lib/desk-evidence';
import {
  correctionKey, getDocument, listDocuments, removeDocument, saveDocument, savedCorrection, sourceId,
  type DeskClaim, type DeskDocument, type DeskEvidence, type DeskSource,
} from './lib/desk-library';

declare global {
  interface Window { offlineDesk: OfflineDeskAPI }
}

const reportLimit = 1024 * 1024;
const pdfExtension = PDF_FORMAT.ext;
const reportExtensions = [pdfExtension, '.txt', '.md'];
const assets = { cMapUrl: './cmaps/', cMapPacked: true, standardFontDataUrl: './standard_fonts/', wasmUrl: './wasm/' };
const emptyEvidence = 'I couldn’t find enough evidence to answer. Try using a term from the PDF or specifying a page.';
const selectedKey = 'offline-pdf-desk.selected';
useAppStore.setState(({ settings }) => ({ settings: { ...settings, uiLanguage: 'en' } }));

function citationLabel(source: DeskEvidence): string {
  const label = source.kind === 'original' ? PDF_FORMAT.label : 'Report · ' + source.name;
  return source.page === null ? label : label + ' · ' + formatUnitLabel(source.page);
}

function isPdf(name: string): boolean {
  return name.toLowerCase().endsWith(pdfExtension) && name.length > pdfExtension.length;
}

async function readSource(file: File, bytes: ArrayBuffer, id: string, progress: (text: string) => void): Promise<DeskSource> {
  if (!isPdf(file.name)) {
    const text = (await file.text()).trim();
    if (!text) throw new Error('The report file is empty.');
    return { id, name: file.name, pages: [text] };
  }
  const pdf = await parsePdf(bytes, file.name, file.name, {
    extractImages: false, enableOcrFallback: true, minimumTextChars: 1, assets,
    onOcrProgress: (done, total) => progress('Reading scanned pages · ' + done + ' of ' + total),
  });
  return { id, name: file.name, pdf: file, pages: pdf.pageTexts ?? [] };
}

function DictionaryDefinitions({ result }: { result: DictionaryResult }) {
  return <div className="dictionary-definitions">
    <p className="overview-note">English dictionary · WordNet 3.1</p>
    {result.entries.length ? <>
      <h3>{result.word}</h3>
      <ul>{result.entries.map(({ partOfSpeech, definition }, index) =>
        <li key={index}><strong>{partOfSpeech}</strong> {definition}</li>)}</ul>
    </> : <p>No dictionary entry for “{result.word}”.</p>}
  </div>;
}

function App() {
  const [library, setLibrary] = useState<Awaited<ReturnType<typeof listDocuments>>>([]);
  const [active, setActive] = useState<DeskDocument>();
  const [status, setStatus] = useState<DeskStatus>();
  const [question, setQuestion] = useState('');
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [checking, setChecking] = useState(true);
  const [loadingLibrary, setLoadingLibrary] = useState(true);
  const [showPaste, setShowPaste] = useState(false);
  const [reportTitle, setReportTitle] = useState('');
  const [reportText, setReportText] = useState('');
  const [editing, setEditing] = useState<{ index: number; answer: string }>();
  const [dictionaryWord, setDictionaryWord] = useState('');
  const [dictionaryResult, setDictionaryResult] = useState<DictionaryResult>();
  const [dictionaryError, setDictionaryError] = useState('');
  const [dictionaryBusy, setDictionaryBusy] = useState(false);
  const [shown, setShown] = useState<{ source: DeskSource | undefined; page: number; evidence?: DeskEvidence; bytes?: Uint8Array; jump: number }>();
  const pdfInput = useRef<HTMLInputElement>(null);
  const reportInput = useRef<HTMLInputElement>(null);
  const dictionaryDialog = useRef<HTMLDialogElement>(null);
  const work = useRef(false);
  const request = useRef<string | null>(null);
  const sourceSelection = useRef(0);
  const chatEnd = useRef<HTMLDivElement>(null);
  const excerpts = useMemo(() => active ? sourceExcerpts(active) : [], [active?.id, active?.reports, active?.pages]);

  function choose(document: DeskDocument | undefined) {
    setActive(document);
    setQuestion('');
    setShowPaste(false);
    setReportTitle('');
    setReportText('');
    setEditing(undefined);
    closeSource();
    if (document) localStorage.setItem(selectedKey, document.id);
    else localStorage.removeItem(selectedKey);
  }

  async function checkAI() {
    setChecking(true);
    try {
      setStatus(await window.offlineDesk.status());
    } catch {
      setStatus({ ready: false, error: 'Could not check local AI. Try again.' });
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    void checkAI();
    void (async () => {
      const records = await listDocuments();
      setLibrary(records);
      const id = localStorage.getItem(selectedKey);
      const pick = records.find((entry) => entry.id === id) ?? records[0];
      if (pick) choose(await getDocument(pick.id));
    })().catch(() => setError('Could not load the local library.')).finally(() => setLoadingLibrary(false));
  }, []);

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ block: 'end' });
  }, [active?.id, active?.turns.length, pending]);

  async function run(label: string, task: () => Promise<void>) {
    if (work.current) return;
    work.current = true;
    setProgress(label);
    setError('');
    try {
      await task();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'This action could not be completed.');
    } finally {
      work.current = false;
      setProgress('');
    }
  }

  async function openDocument(id: string) {
    await run('Loading PDF…', async () => {
      const document = await getDocument(id);
      if (!document) throw new Error('This PDF is missing from the local library.');
      choose(document);
    });
  }

  async function importPdf(file: File) {
    await run('Importing PDF…', async () => {
      if (!isPdf(file.name)) throw new Error('Choose a PDF file.');
      if (file.size > MAX_PDF_SIZE_BYTES) throw new Error('Choose a PDF under 100 MB.');
      const bytes = await file.arrayBuffer();
      const id = await sourceId(bytes);
      const existing = await getDocument(id);
      if (existing) { choose(existing); return; }
      const source = await readSource(file, bytes, id, setProgress);
      const document = { ...source, pdf: file, added: Date.now(), reports: [], turns: [] };
      await saveDocument(document);
      choose(document);
      setLibrary(await listDocuments());
    });
  }

  async function removePdf(id: string, name: string) {
    if (work.current || !window.confirm('Remove “' + name + '” and its saved chat, reports, and corrections from this library?')) return;
    await run('Removing PDF…', async () => {
      await removeDocument(id);
      const remaining = library.filter((entry) => entry.id !== id);
      setLibrary(remaining);
      if (active?.id === id) {
        choose(undefined);
        if (remaining[0]) choose(await getDocument(remaining[0].id));
      }
    });
  }

  async function updateCorrection(question: string, answer: string | undefined) {
    if (!active) return;
    await run('Saving correction…', async () => {
      const key = correctionKey(question);
      const corrections = answer === undefined ? { ...active.corrections } : { ...active.corrections, [key]: answer };
      if (answer === undefined) delete corrections[key];
      const updated = { ...active, corrections };
      await saveDocument(updated);
      setActive(updated);
      setEditing(undefined);
    });
  }

  async function lookupDictionary(event: FormEvent) {
    event.preventDefault();
    const word = dictionaryWord.trim();
    if (!word || dictionaryBusy) return;
    setDictionaryBusy(true);
    setDictionaryResult(undefined);
    setDictionaryError('');
    try {
      const result = await window.offlineDesk.define(word);
      if ('error' in result) setDictionaryError(result.error);
      else setDictionaryResult(result);
    } catch {
      setDictionaryError('The offline dictionary could not be opened.');
    } finally {
      setDictionaryBusy(false);
    }
  }

  async function addReport(file: File) {
    if (!active) return;
    await run('Attaching report…', async () => {
      if (!reportExtensions.some((ext) => file.name.toLowerCase().endsWith(ext) && file.name.length > ext.length)) {
        throw new Error('Choose a PDF, TXT or Markdown report.');
      }
      const maximum = isPdf(file.name) ? MAX_PDF_SIZE_BYTES : reportLimit;
      if (file.size > maximum) throw new Error('Choose a report under 100 MB for PDF or 1 MB for plain text.');
      const bytes = await file.arrayBuffer();
      const id = await sourceId(bytes);
      if (id === active.id) throw new Error('This file is the original PDF.');
      if (active.reports.some((saved) => saved.id === id)) throw new Error('This report is already attached.');
      const report = await readSource(file, bytes, id, setProgress);
      const updated = { ...active, reports: [...active.reports, report] };
      await saveDocument(updated);
      setActive(updated);
      setShowPaste(false);
      setReportTitle('');
      setReportText('');
    });
  }

  function pasteReport(event: FormEvent) {
    event.preventDefault();
    const text = reportText.trim();
    if (!text) return;
    const name = reportTitle.trim() || 'Pasted report';
    void addReport(new File([text], name + '.txt', { type: 'text/plain' }));
  }

  async function detachReport(id: string) {
    if (!active) return;
    await run('Removing report…', async () => {
      const updated = { ...active, reports: active.reports.filter((report) => report.id !== id) };
      await saveDocument(updated);
      setActive(updated);
      if (shown?.source?.id === id) closeSource();
    });
  }

  function closeSource() {
    sourceSelection.current++;
    useAppStore.setState({ pdfBytes: null });
    setShown(undefined);
  }

  async function showSource(source: DeskSource | undefined, page: number, evidence?: DeskEvidence) {
    const sequence = ++sourceSelection.current;
    try {
      const bytes = shown?.source?.id === source?.id && shown?.bytes
        ? shown.bytes : source?.pdf && new Uint8Array(await source.pdf.arrayBuffer());
      if (sequence !== sourceSelection.current) return;
      if (bytes !== useAppStore.getState().pdfBytes) useAppStore.setState({ pdfBytes: bytes ?? null });
      setShown({ source, page, evidence, bytes, jump: sequence });
    } catch {
      if (sequence === sourceSelection.current) setError('Could not open the cited source.');
    }
  }

  async function ask(event: FormEvent) {
    event.preventDefault();
    const input = question.trim();
    if (!active || !input || work.current) return;
    const term = definitionTerm(input);
    const correction = savedCorrection(active, input);
    if (!status?.ready && !correction && !term) return;
    await run('Answering on this PC…', async () => {
      const id = crypto.randomUUID();
      request.current = id;
      setPending(input);
      try {
        const overview = isOverviewQuestion(input);
        const evidence = status?.ready && !correction
          ? overview ? selectOverviewEvidence(excerpts) : selectEvidence(input, excerpts)
          : [];
        let claims: DeskClaim[] | null = evidence.length ? null : [];
        for (let attempt = 0; claims === null && attempt < 2; attempt++) {
          const retry = attempt > 0;
          if (retry) setProgress('Preparing a shorter answer…');
          const result = await window.offlineDesk.answer(id, evidencePrompt(input, evidence, { overview, retry }));
          if (request.current !== id) return;
          if ('error' in result) throw new Error(result.error);
          claims = result.truncated ? null : extractClaims(result.text, evidence);
        }
        if (claims === null) throw new Error('The local model could not finish a complete answer. Try asking about a specific section.');
        if (!overview && claims.length) {
          setProgress('Checking the answer against its sources…');
          const result = await window.offlineDesk.answer(id, verificationPrompt(input, claims, evidence), 'verify');
          if (request.current !== id) return;
          if ('error' in result) throw new Error(result.error);
          claims = result.truncated ? [] : verifiedClaims(result.text, claims);
        }
        let dictionary: DictionaryResult | undefined;
        if (term && !claims.length && !correction) {
          const result = await window.offlineDesk.define(term);
          if (request.current !== id) return;
          if ('error' in result) throw new Error(result.error);
          dictionary = result;
        }
        const updated = { ...active, turns: [...active.turns, { question: input, claims, overview, dictionary }] };
        await saveDocument(updated);
        setActive(updated);
        setQuestion('');
      } finally {
        request.current = null;
        setPending('');
      }
    });
  }

  const blankPages = active?.pages.filter((page) => !page.trim()).length ?? 0;
  const disabled = loadingLibrary || progress !== '';
  const canAsk = !!question.trim() && (!!status?.ready || !!definitionTerm(question) || !!(active && savedCorrection(active, question)));

  return (
    <div className="desk">
      <header className="desk-top">
        <div className="brand"><span className="brand-mark" aria-hidden="true">P</span> Offline PDF Desk</div>
        <div className="engine">
          <button className="outline dictionary-button" onClick={() => dictionaryDialog.current?.showModal()}>Dictionary</button>
          <span className={status?.ready ? 'engine-dot ready' : 'engine-dot'} aria-hidden="true" />
          <span role="status">{checking ? 'Checking local AI…' : status?.ready ? 'Local AI ready' : 'Setup required'}</span>
          {!checking && !status?.ready && <button className="text-button" onClick={() => void checkAI()}>Check again</button>}
        </div>
      </header>
      <dialog ref={dictionaryDialog} aria-labelledby="dictionary-title" className="desk-dictionary">
        <div className="dictionary-heading">
          <h2 id="dictionary-title">English dictionary</h2>
          <button className="outline" onClick={() => dictionaryDialog.current?.close()}>Close</button>
        </div>
        <form onSubmit={(event) => void lookupDictionary(event)}>
          <label htmlFor="dictionary-word">Word or phrase</label>
          <div className="compose">
            <input id="dictionary-word" value={dictionaryWord} maxLength={100} onChange={(event) => setDictionaryWord(event.target.value)} />
            <button className="primary" disabled={dictionaryBusy || !dictionaryWord.trim()}>Look up</button>
          </div>
        </form>
        {dictionaryError && <p className="notice error" role="alert">{dictionaryError}</p>}
        {dictionaryResult && <DictionaryDefinitions result={dictionaryResult} />}
      </dialog>
      <div className={'desk-body' + (shown ? ' with-source' : '')}>
        <aside className="desk-library" aria-label="PDF library">
          <button className="primary import-button" onClick={() => pdfInput.current?.click()} disabled={disabled}>＋ Import PDF</button>
          <input hidden type="file" ref={pdfInput} accept={pdfExtension} onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void importPdf(file);
          }} />
          <h2>Your PDFs</h2>
          <ul className="library-items">
            {library.map((entry) => (
              <li className="library-row" key={entry.id}>
                <button className="library-item" aria-current={entry.id === active?.id ? 'true' : undefined}
                  title={entry.name} onClick={() => void openDocument(entry.id)} disabled={disabled}>
                  <span className="file-indicator" aria-hidden="true">PDF</span><span>{entry.name}</span>
                </button>
                <button className="detach remove-pdf" title={'Remove ' + entry.name} aria-label={'Remove ' + entry.name}
                  disabled={disabled} onClick={() => void removePdf(entry.id, entry.name)}>×</button>
              </li>
            ))}
          </ul>
          {!library.length && <p className="muted">Your imported PDFs appear here.</p>}
          {active && <section className="reports" aria-labelledby="reports-title">
            <h2 id="reports-title">Supporting reports</h2>
            <ul className="report-list">
              {active.reports.map((report) => <li key={report.id}>
                <button className="report-name" title={report.name} onClick={() => void showSource(report, 1)}>{report.name}</button>
                <button className="detach" title={'Remove ' + report.name} aria-label={'Remove ' + report.name}
                  disabled={disabled} onClick={() => void detachReport(report.id)}>×</button>
              </li>)}
            </ul>
            <div className="attach-actions">
              <button className="outline" onClick={() => reportInput.current?.click()} disabled={disabled}>Attach file</button>
              <button className="text-button" onClick={() => setShowPaste(!showPaste)} disabled={disabled}
                aria-expanded={showPaste}>Paste report</button>
            </div>
            <input hidden type="file" ref={reportInput} accept={reportExtensions.join(',')} onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void addReport(file);
            }} />
            {showPaste && <form className="paste-form" onSubmit={pasteReport}>
              <label htmlFor="report-title">Report title</label>
              <input id="report-title" value={reportTitle} maxLength={100} onChange={(event) => setReportTitle(event.target.value)} />
              <label htmlFor="report-body">Report text</label>
              <textarea id="report-body" rows={5} value={reportText} maxLength={250000} onChange={(event) => setReportText(event.target.value)} required />
              <button className="primary" disabled={disabled || !reportText.trim()}>Attach report</button>
            </form>}
          </section>}
        </aside>
        <main className="desk-chat">
          {!checking && status && !status.ready && <div className="notice">{status.error}</div>}
          {error && <div className="notice error" role="alert">{error}</div>}
          {active ? <>
            <div className="doc-heading">
              <div><h1>{active.name}</h1><p>{active.pages.length} {active.pages.length === 1 ? 'page' : 'pages'}</p></div>
              <button className="outline" onClick={() => void showSource(active, 1)}>View PDF</button>
            </div>
            {blankPages > 0 && <p className="notice">{blankPages} {blankPages === 1 ? 'page has' : 'pages have'} no searchable text.</p>}
            <div className="thread" aria-label="Document conversation" aria-live="polite">
              {!active.turns.length && !pending && <div className="chat-start">
                <h2>What would you like to know?</h2>
                <p>Ask about this PDF. Open a citation to read the source page.</p>
              </div>}
              {active.turns.map((turn, index) => {
                const correction = savedCorrection(active, turn.question);
                return <article key={index} className="turn">
                <p className="question">{turn.question}</p>
                <div className="answer">
                  {correction ? <>
                    <p className="overview-note">Your saved answer</p>
                    <p>{correction}</p>
                  </> : <>
                  {!turn.claims.length && !turn.dictionary && <p>{emptyEvidence}</p>}
                  {turn.dictionary && <DictionaryDefinitions result={turn.dictionary} />}
                  {turn.overview && turn.claims.length > 0 && <p className="overview-note">Overview based on passages across the PDF.</p>}
                  {turn.claims.map((claim, claimIndex) => <div className="claim" key={claimIndex}>
                    <p>{claim.text}</p>
                    <div className="citations">{claim.sources.map((citation, citeIndex) => <button
                      key={citeIndex} className="citation" onClick={() => {
                        const source = [active, ...active.reports].find((item) => item.id === citation.sourceId);
                        void showSource(source, citation.page ?? 1, citation);
                      }}>{citationLabel(citation)}</button>)}</div>
                  </div>)}
                  </>}
                  {editing?.index === index ? <form className="correction-form" onSubmit={(event) => {
                    event.preventDefault();
                    if (editing.answer.trim()) void updateCorrection(turn.question, editing.answer.trim());
                  }}>
                    <label htmlFor="desk-correction">Correct answer</label>
                    <textarea id="desk-correction" rows={3} value={editing.answer} maxLength={4000}
                      onChange={(event) => setEditing({ index, answer: event.target.value })} />
                    <div className="attach-actions">
                      <button className="primary" disabled={disabled || !editing.answer.trim()}>Save correction</button>
                      <button type="button" className="text-button" onClick={() => setEditing(undefined)}>Cancel</button>
                      {correction && <button type="button" className="text-button" disabled={disabled}
                        onClick={() => void updateCorrection(turn.question, undefined)}>Forget correction</button>}
                    </div>
                  </form> : <button className="text-button correction-button" disabled={disabled}
                    onClick={() => setEditing({ index, answer: correction ?? '' })}>{correction ? 'Edit correction' : 'Correct this answer'}</button>}
                </div>
              </article>;
              })}
              {pending && <p className="question">{pending}</p>}
              <div ref={chatEnd} />
            </div>
            <form className="ask-form" onSubmit={(event) => void ask(event)}>
              <label htmlFor="desk-question">Question about this PDF</label>
              <div className="compose">
                <textarea id="desk-question" rows={2} maxLength={1200} placeholder="Type your question…"
                  value={question} onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }} />
                {pending ? <button className="outline" type="button" onClick={() => {
                  const id = request.current;
                  if (id) {
                    request.current = null;
                    void window.offlineDesk.abort(id);
                  }
                }}>Stop</button> : <button className="primary" disabled={disabled || !canAsk}>Ask</button>}
              </div>
            </form>
          </> : <div className="start-panel">
            <h1>Ask your PDF</h1>
            <p>Import a PDF to start asking questions and checking the answers against the original pages.</p>
            <button className="primary" onClick={() => pdfInput.current?.click()} disabled={disabled}>Import a PDF</button>
          </div>}
          {progress && <p className="desk-progress" role="status">{progress}</p>}
        </main>
        {shown && <section className="desk-source" aria-label="Source viewer">
          <div className="source-heading">
            <div><h2>{shown.source?.name ?? shown.evidence?.name}</h2>
              <p>{shown.evidence ? citationLabel(shown.evidence) : shown.source?.pdf ? PDF_FORMAT.label : 'Report'}</p></div>
            {!shown.bytes && <button className="outline" onClick={closeSource}>Close</button>}
          </div>
          {shown.evidence && <blockquote>{shown.evidence.excerpt}</blockquote>}
          {shown.bytes && shown.source ? <div className="desk-pdf-viewer">
            <PdfViewer pdfBytes={shown.bytes} targetPage={shown.page} assets={assets}
              onClose={closeSource} jumpNonce={shown.jump} onPageChange={(page) => void showSource(shown.source, page)} />
          </div>
            : shown.source && <pre className="report-text">{shown.source.pages.join('\n\n')}</pre>}
          {!shown.source && <p className="notice">This report was removed from the PDF.</p>}
        </section>}
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
