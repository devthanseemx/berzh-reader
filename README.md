# Berzh Reader

Berzh Reader is a Windows-first PDF reader built with Tauri 2, TypeScript, Vite, and PDF.js. The interface is split into feature modules so the document model, tabs, PDF rendering, workspace, and styling can evolve independently.

## Requirements

- Node.js 20.19+ or 22.12+
- Rust stable with the `x86_64-pc-windows-msvc` target
- Visual Studio 2022 C++ build tools and Windows 10/11 SDK
- Microsoft Edge WebView2 Runtime

## Run on Windows

From the project directory in PowerShell:

```powershell
npm install
npm run tauri dev
```

Create a production desktop build with:

```powershell
npm run tauri build
```

## Project structure

```text
src/
  app/                      Application entry and workspace orchestration
  features/
    documents/              Open-document state and tab rendering
    pdf-viewer/             PDF.js loading, rendering, and zoom calculations
    workspace/              Reader controls, shortcuts, and view state
  shared/                   Small reusable DOM and error helpers
  styles/                   Design tokens and application styles
src-tauri/
  capabilities/             Tauri window permissions
  src/                      Minimal Rust application shell
```

## First feature slice

- Open several PDFs at once and switch between document tabs.
- Keep each tab's page and zoom state while loading only the active PDF into PDF.js.
- Navigate pages, zoom, fit to width/page, and unlock password-protected PDFs.
- Keep rendering in PDF.js's worker and render the current page to a canvas.

The active-document-only strategy limits simultaneous PDF rendering memory, but switching tabs reloads that file. This first slice is a viewer; editing, annotations, text search, thumbnails, and mobile layouts are not included yet.
