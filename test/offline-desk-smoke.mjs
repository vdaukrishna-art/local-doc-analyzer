import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const live = process.argv.includes('--live');
const packaged = process.argv.includes('--packaged');
const summaryArg = process.argv.indexOf('--summary-pdf');
const summaryPdf = summaryArg >= 0 ? resolve(process.argv[summaryArg + 1]) : null;
const profile = await mkdtemp(join(tmpdir(), 'offline-desk-test-'));
const wait = 250_000;

async function waitForAnswer(page, text) {
  const answer = page.locator('.answer').getByText(text);
  const error = page.getByRole('alert');
  await answer.or(error).first().waitFor({ timeout: wait });
  if (await error.isVisible()) throw new Error(await error.innerText());
}

async function builtinPdf(lines) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const line of lines) {
    const page = pdf.addPage();
    page.drawText(line, { x: 50, y: 740, size: 12, font });
  }
  return Buffer.from(await pdf.save());
}

async function start() {
  const env = { ...process.env, DOC_ANALYZER_USER_DATA: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    ...(packaged ? { executablePath: resolve('dist/offline-desk/win-unpacked/Offline PDF Desk.exe') } : { args: ['.'] }),
    env,
  });
  if (!live) {
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('desk:status');
      ipcMain.removeHandler('desk:answer');
      ipcMain.handle('desk:status', () => ({ ready: true, model: 'stub' }));
      let summaryAttempts = 0;
      ipcMain.handle('desk:answer', (_event, _id, prompt, mode) => {
        if (mode === 'verify') {
          const { question, claims } = JSON.parse(prompt);
          return { text: JSON.stringify({ keep: question.includes('color') ? [] : claims.map(({ id }) => id) }) };
        }
        const { question, excerpts } = JSON.parse(prompt.split('\n\n').at(-1));
        if (question === 'Summary' && ++summaryAttempts === 1) {
          return { text: '{"claims":[{"text":"Incomplete summary', truncated: true };
        }
        const code = question.includes('report') ? 'MAPLE-22' : 'CEDAR-704';
        const source = excerpts.find(({ excerpt }) => excerpt.includes(code));
        return { text: JSON.stringify({ claims: source ? [{ text: code, sources: [source.id] }] : [] }) };
      });
    });
    await (await app.firstWindow()).reload();
  }
  return app;
}

let app;
try {
  const original = await builtinPdf(['This page introduces the district archive.', 'The district archive access code is CEDAR-704.']);
  const other = await builtinPdf(['The observatory opened in 2012.']);
  const report = await builtinPdf(['This page is the report cover.', 'The supporting report review code is MAPLE-22.']);
  app = await start();
  let page = await app.firstWindow();
  await page.getByText('Local AI ready').waitFor({ timeout: 45_000 });
  const blocked = await page.evaluate(async () => {
    try { await fetch('https://example.invalid'); return false; }
    catch { return true; }
  });
  assert.ok(blocked);
  await page.getByRole('button', { name: 'Dictionary', exact: true }).click();
  const dictionary = page.getByRole('dialog', { name: 'English dictionary' });
  await dictionary.getByLabel('Word or phrase').fill('liquidity');
  await dictionary.getByRole('button', { name: 'Look up' }).click();
  await dictionary.getByRole('heading', { name: 'liquidity', exact: true }).waitFor();
  await dictionary.getByText(/WordNet 3.1/).waitFor();
  assert.ok(await dictionary.locator('li').count() > 0);
  await dictionary.getByRole('button', { name: 'Close', exact: true }).click();

  const pdfPicker = page.locator('input[accept=".pdf"]');
  await pdfPicker.setInputFiles({ name: 'District archive.pdf', mimeType: 'application/pdf', buffer: original });
  await page.getByRole('heading', { name: 'District archive.pdf' }).waitFor();
  await page.getByLabel('Question about this PDF').fill('What is the district archive access code?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await waitForAnswer(page, /CEDAR-704/);
  await page.getByRole('button', { name: /^PDF · p\.\s*2$/ }).click();
  const viewer = page.getByRole('region', { name: 'Source viewer' });
  await viewer.getByText('Page 2 of 2', { exact: true }).first().waitFor();
  await viewer.getByText(/district archive access code is CEDAR-704/i).waitFor();
  await viewer.locator('canvas').first().waitFor();
  await viewer.getByRole('button', { name: 'Close viewer', exact: true }).click();
  const archiveQuestion = 'What is the district archive access code?';
  const archiveTurn = page.locator('.turn').filter({ has: page.getByText(archiveQuestion, { exact: true }) });
  await archiveTurn.getByRole('button', { name: 'Correct this answer' }).click();
  await archiveTurn.getByLabel('Correct answer', { exact: true }).fill('The verified test correction is SPRUCE-998.');
  await archiveTurn.getByRole('button', { name: 'Save correction' }).click();
  await archiveTurn.getByText('Your saved answer', { exact: true }).waitFor();

  if (!live) {
    await page.getByLabel('Question about this PDF').fill('What color is the district archive?');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await waitForAnswer(page, /couldn.t find enough evidence/);
  }
  await page.getByLabel('Question about this PDF').fill('What does liquidity mean?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await waitForAnswer(page, /WordNet 3.1/);

  if (!live) {
    await page.getByLabel('Question about this PDF').fill('Summary');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await page.getByText('Overview based on passages across the PDF.').waitFor();
    await page.locator('.turn').filter({ has: page.getByText('Summary', { exact: true }) })
      .getByRole('button', { name: /^PDF · p\.\s*2$/ }).waitFor();
  }

  await page.locator('input[accept=".pdf,.txt,.md"]').setInputFiles({ name: 'AI review.pdf', mimeType: 'application/pdf', buffer: report });
  await page.getByRole('button', { name: 'AI review.pdf', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Paste report' }).click();
  await page.getByLabel('Report title').fill('Supplement');
  await page.getByLabel('Report text').fill('This note was generated by an external AI.');
  await page.getByRole('button', { name: 'Attach report', exact: true }).click();
  await page.getByRole('button', { name: 'Supplement.txt', exact: true }).waitFor();

  await page.getByLabel('Question about this PDF').fill('What is the supporting report review code?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await waitForAnswer(page, /MAPLE-22/);
  await page.getByRole('button', { name: /^Report · AI review\.pdf · p\.\s*2$/ }).click();
  await viewer.getByText('Page 2 of 2', { exact: true }).first().waitFor();
  await viewer.getByText(/supporting report review code is MAPLE-22/i).waitFor();
  await viewer.getByRole('button', { name: 'Close viewer', exact: true }).click();

  await pdfPicker.setInputFiles({ name: 'Observatory.pdf', mimeType: 'application/pdf', buffer: other });
  await page.getByRole('heading', { name: 'Observatory.pdf' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'AI review.pdf', exact: true }).count(), 0);
  assert.equal(await page.getByText('What is the district archive access code?').count(), 0);
  await page.getByLabel('Question about this PDF').fill('What is the district archive access code?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await waitForAnswer(page, /couldn.t find enough evidence/);
  await page.getByRole('button', { name: 'District archive.pdf', exact: true }).click();
  await page.getByRole('heading', { name: 'District archive.pdf' }).waitFor();
  await app.close();
  app = await start();
  page = await app.firstWindow();
  await page.getByRole('heading', { name: 'District archive.pdf' }).waitFor();
  await page.getByRole('button', { name: 'AI review.pdf', exact: true }).waitFor();
  await page.getByText('What is the supporting report review code?').waitFor();
  await page.getByLabel('Question about this PDF').fill(archiveQuestion.toUpperCase());
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await page.locator('.turn').last().getByText(/SPRUCE-998/).waitFor();
  assert.equal(await page.locator('.turn').last().getByRole('button', { name: /^PDF ·/ }).count(), 0);

  await page.getByRole('button', { name: 'Observatory.pdf', exact: true }).click();
  await page.getByRole('heading', { name: 'Observatory.pdf' }).waitFor();
  page.once('dialog', (confirmation) => confirmation.accept());
  await page.getByRole('button', { name: 'Remove Observatory.pdf', exact: true }).click();
  await page.getByRole('button', { name: 'Observatory.pdf', exact: true }).waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: 'District archive.pdf' }).waitFor();
  assert.equal(await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('offline-pdf-desk', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction('documents').objectStore('documents').count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  }), 1);
  console.log('Passed: verified PDF answers, citations, report scope, dictionary, corrections across restart, and removal.');
  if (summaryPdf) {
    await page.locator('input[accept=".pdf"]').setInputFiles(summaryPdf);
    await page.getByLabel('Question about this PDF').waitFor({ timeout: 90_000 });
    await page.getByRole('heading', { name: summaryPdf.split(/[\\/]/).at(-1), exact: true }).waitFor({ timeout: 90_000 });
    await page.getByLabel('Question about this PDF').fill('Summary');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await waitForAnswer(page, 'Overview based on passages across the PDF.');
    const summary = page.locator('.turn').filter({ has: page.getByText('Summary', { exact: true }) });
    const citations = summary.getByRole('button', { name: /^PDF · p\.\s*\d+/ });
    const citedPages = (await citations.allTextContents()).map((label) => Number(label.match(/\d+$/)?.[0]));
    assert.ok(citedPages.some((number) => number > 1));
    await citations.first().click();
    await page.getByRole('region', { name: 'Source viewer', exact: true }).locator('canvas').first().waitFor();
    console.log('Passed: real PDF summary and page citations.');
  }
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
}
