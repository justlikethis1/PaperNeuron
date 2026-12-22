# PaperNeuron

[简体中文](./README.md) · **English** · [User manual (Chinese)](./docs/guide.zh-CN.md) · [Release notes](https://github.com/justlikethis1/PaperNeuron/releases/tag/v0.1.5)

Link an equation in one paper to a derivation in another, and leave a note explaining the connection. PaperNeuron keeps page references from PDFs alongside Markdown notes and lets you follow those links from a 2D board or a 3D map. **Local reading and graph editing work without an account, a cloud database or an API key.**

**[Download for Windows x64 · v0.1.5 portable ZIP (34.6 MiB)](https://github.com/justlikethis1/PaperNeuron/releases/download/v0.1.5/PaperNeuron-0.1.5-win-x64.zip)** · [SHA-256 checksum](https://github.com/justlikethis1/PaperNeuron/releases/download/v0.1.5/PaperNeuron-0.1.5-win-x64.zip.sha256) · [Run from source](#run-from-source)

![The built-in 3D map connecting five papers and a research hypothesis](./docs/images/star-map.png)

## Get started

The interface and bundled reading guides are in Simplified Chinese. The steps below include the labels you will see on screen.

1. **Launch.** On Windows 10/11 x64, **extract the entire ZIP** and double-click `PaperNeuron.exe`. Keep the `app` folder next to it. Node.js is bundled. The launcher opens `http://127.0.0.1:4196` in your default browser. Use a recent Edge or Chrome. The launcher is unsigned; [check the download](#verify-the-download) before running it.
2. **Explore the example.** A new profile starts with an empty board. Select **切回原星图** (example map), open **MeanFlow** in the index and hover over its second equation to highlight the corresponding code. Click **推导** to return to the derivation.
3. **Build your own graph.** Return to the overview and select **进入我的网络** (my network). Drop a PDF or Markdown file, or use **添加论文** (add paper) to enter a title, DOI, arXiv ID or link. Select **关联** (link) on two cards in turn and describe their relationship.
4. **Quit.** Save your edits, close the tab and select **停止并退出** (stop and exit) in the launcher. Closing the tab alone does not stop the local server.

![MeanFlow workshop with an equation in the reading pane and lines 2–4 highlighted in the teaching example](./docs/images/workshop.png)

## From evidence to a graph

| Task | How to do it |
| --- | --- |
| Check a claim | Open **编写精读章节** (write a section), search the local PDF text, select a quote and keep its page number alongside your analysis or table. Run OCR separately for scanned documents. |
| Compare derivations | Choose another paper under **并排比较** (side by side). Select the circular handles next to two equations. A saved link can take you back to either endpoint. |
| Organize a project | Create separate networks, arrange cards and filter tags. Press `/` to search titles, authors, identifiers or section titles. The 2D board works without WebGL. |
| Track an open question | Press `Alt+G` to add a hypothesis. When you find a matching arXiv paper, activate the node without losing its notes or connections. |

**Make an equation linkable.** In **编辑笔记** (edit notes), put each `$$` delimiter on its own line. Give repeated equations distinct headings so that existing links can follow later edits.

```markdown
## Linear path from noise to data

$$
x_t = (1-t)x_0 + t x_1
$$
```

Flow Matching, SiT, MeanFlow, DepthFM and Lotus have built-in reading guides. The annotated derivations, code mappings and interactive examples are teaching material, not automatically generated analyses of arbitrary papers. To link an equation from a reading section, use **摘录到笔记** (excerpt to notes) and save it first.

**Import limits:** Each PDF can contain up to 32 MiB, 500 pages and 3 million characters. Markdown files are limited to 2 MiB each. Each network holds up to 500 nodes and 6,000 connections. PDF extraction is text only; check columns, equations and figures against the original.

## Storage, backups and upgrades

- **Your library lives in the browser, not the application folder.** Graphs and notes use localStorage. Extracted PDF text uses IndexedDB. Use the same browser profile, address and port. Avoid private browsing and do not clear site data.
- **Back up each network separately.** Open **本地备份** (local backup) to download a ZIP. It contains unencrypted Markdown, JSON, sections and quotes, but not the original PDF or the full-text cache. Keep your PDFs separately. Restoring replaces the selected graph; try it in a new empty network first.
- **Before upgrading**, save your edits, export your networks and stop the old launcher. Extract the new version to a separate directory. Use the same browser profile and address. If the library is visible, no restore is needed. Never edit from old and new tabs at the same time.
- **If the network index is damaged**, choose **找回已有网络** (recover existing networks) under local backup. If a folder update was interrupted, keep the folder intact and try opening `.paperneuron\previous-backup.zip` through the ZIP restore option. Use a new directory for future exports.
- **Online features are optional.** Metadata lookups send the identifier to arXiv or Crossref. Retrieving an arXiv PDF is a separate action. The portable edition disables AI assistance. In a source build, sending a selected excerpt requires confirmation each time. If you choose a cloud model, the excerpt goes to that provider.

## Run from source

The frontend uses React, TypeScript and Vite, with Three.js for the 3D map, PDF.js for local text extraction and KaTeX for math. Install Git and **Node.js 22.18.0 or newer**.

```sh
git clone https://github.com/justlikethis1/PaperNeuron.git
cd PaperNeuron
npm ci
npm run build
npm start
```

Open `http://127.0.0.1:4196`. For development, run `npm run dev` instead and use the URL printed in the terminal. The server is for local, single-user use. Do not expose its port to the public internet.

For optional local drafting, copy [`.env.example`](./.env.example) to `.env.local`, set `PAPERNEURON_AI=local` and choose an installed `PAPERNEURON_MODEL`. Start Ollama on `127.0.0.1:11434` with a model that supports structured output, then use `npm run start:configured` instead of `npm start`. Keep secrets out of the repository and `VITE_` variables.

### Test and package

```sh
npm test
npx playwright install chromium
npm run test:e2e
```

On Windows x64, run `npm run package:win` with an official Node.js runtime and the .NET Framework 4.x compiler. Packaging needs internet access to verify Node.js and retrieve third-party license text. Free port 4196 and run `npm run test:win` to test the extracted ZIP.

### Verify the download

Run the following in PowerShell from your download directory. The result should match the v0.1.5 SHA-256 below (ignoring case). The checksum verifies the file contents, not the publisher's identity.

```powershell
(Get-FileHash -Algorithm SHA256 .\PaperNeuron-0.1.5-win-x64.zip).Hash
```

`32919a870e6e17b56c67dbe747259211ac4722a413f9da330d16687c52dd794a`
