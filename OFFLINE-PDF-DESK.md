# Offline PDF Desk

A Windows x64 fork of [Local Doc Analyzer](https://github.com/wpdlf/local-doc-analyzer) for asking questions about one PDF and its attached reports. It uses the upstream PDF parser, viewer, OCR integration, and text chunker.

## Install and set up

1. Run `Offline-PDF-Desk-Setup.exe` to install the desktop app. The installer is unsigned.
2. While connected to the internet, run `scripts/Setup-Local-AI.ps1` from PowerShell. The installer also places it in the app's `resources` folder. The script downloads portable Ollama and the Gemma 4 model into `%LOCALAPPDATA%\Offline PDF Desk`. This takes several gigabytes of downloads and disk space. Keep the PC connected until the script says local AI is ready.
3. Open **Offline PDF Desk**. If it was open during setup, click **Check again**.

After setup, the app starts its own loopback-only Ollama process with cloud features disabled. The app has no account, paid API, or background update checks. The installer and model folders can also be transferred from a prepared Windows PC to an offline PC. On the target, place the `ollama` and `models` folders under `%LOCALAPPDATA%\Offline PDF Desk`.

## Ask about a PDF

- Choose **Import PDF**, then ask about the selected PDF. Click a citation to see the exact source excerpt and open its PDF page.
- Type **Summary** for a cited overview based on passages sampled across the PDF. Ask about a chapter, page, or topic to explore it in detail.
- For document questions, the app searches the selected PDF and its attached reports, then checks draft claims against the question and the cited passages. Use PDF viewer page numbers when you want a specific page.
- Use **Correct this answer** to save your own answer for that question on the selected PDF. The app reuses it when you ask the same question again. This works through local storage. Fine-tuning a model is a separate process.
- Use **Dictionary** for offline English definitions from [Princeton WordNet](https://wordnet.princeton.edu/). A question such as **What does liquidity mean?** can also show a dictionary entry when document sources do not answer it.
- Use the **×** next to a PDF to remove the app's imported copy and its saved chat, corrections, and attachments.
- Use **Attach file** to link another PDF, a UTF-8 TXT file, or a Markdown file to the selected PDF. **Paste report** saves text you paste into the app. PDF reports have their own page citations. Text reports show the cited excerpt.
- Answers can draw on the selected PDF and its reports. If you select a different PDF, its sources and conversation are loaded. Imported files, reports, and chats are stored locally under `%APPDATA%\Offline PDF Desk`.
- PDF import supports files up to 100 MB and 500 pages. For PDFs without a text layer, the app uses local OCR. Mixed PDFs with unsearchable pages display a notice. Image-only figures in a text PDF may need a supporting report. Check cited excerpts before relying on the answer.

## Build the fork

Use Node.js 22.13 through 24 and npm 10 or later on Windows x64.

```powershell
npm ci
npx install-electron
npm run package:desk
```

The installer is generated under `dist/offline-desk`. For a local run from source, use `npm run build:desk` followed by `npx electron .`.
After packaging, double-click `Start Offline PDF Desk.cmd` in the project folder to open the unpacked Windows build.

Run `node test/offline-desk-smoke.mjs --packaged` for a Windows UI smoke test with a deterministic local model stub. Add `--live` to run it against the installed Gemma model instead.
