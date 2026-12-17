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
  main.ts                   Application entry point
  features/
    documents/              Open-document state and tab rendering
    pdf-viewer/             PDF.js loading, rendering, and zoom calculations
    workspace/              Reader controls, page scrolling, and view state
  shared/                   Reusable DOM, error, and PDF-source helpers
  styles/                   Design tokens and application styles
src-tauri/
  capabilities/             Tauri window permissions
  src/                      Minimal Rust application shell
```

## First feature slice

- Open several PDFs at once and switch between document tabs.
- Open PDFs by dropping one or multiple files onto the viewer; PDF contents are read only as tabs become active.
- Keep each tab's page and zoom state while loading only the active PDF into PDF.js.
- Scroll continuously through PDF pages, or navigate with page controls and keyboard arrows.
- Zoom with the compact right-side controls, Ctrl+mouse wheel, or keyboard shortcuts; fit to width, height, or the whole page while keeping the current page visible as sharper rendering completes.
- Use More options for single- or two-page layouts, first/last page jumps, automatic scrolling, page gutters, read mode, full screen (Escape exits), and printing.
- Single- and two-page layouts advance one page or spread per wheel gesture; zoomed pages still scroll internally before changing pages.
- Print the complete PDF with Ctrl+P or More options using a portrait-oriented print document.
- Use the frameless custom window controls, white/red theme, bundled Inter font, and confirmation prompt when closing a tab.
- Navigate between the Home landing page and the Preferences placeholder from the header.
- Check the public GitHub releases from the app menu and open a published release to download it.
- Keep rendering in PDF.js's worker and render only nearby pages to canvases.

The active-document-only strategy and nearby-page rendering limit simultaneous PDF rendering memory, but switching tabs reloads that file. This first slice is a viewer; editing, annotations, text search, thumbnails, and mobile layouts are not included yet.

The update menu checks published GitHub releases and opens the release page for downloads. Automatic in-app installation is not enabled; Tauri's updater requires signed release artifacts and a configured signing key.
