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
- Check for signed GitHub releases automatically; the profile icon shows a dot when an update is available, and Windows updates download and install from inside the app before restarting.
- Show the Berzh Reader splash screen during startup and use the matching Berzh Reader icon in the Windows taskbar and installers.
- Register PDFs with the Windows installer so Berzh Reader appears in the Open with list and can open a selected PDF at startup.
- Keep rendering in PDF.js's worker and render only nearby pages to canvases.

The active-document-only strategy and nearby-page rendering limit simultaneous PDF rendering memory, but switching tabs reloads that file. This first slice is a viewer; editing, annotations, text search, thumbnails, and mobile layouts are not included yet.

## Signed update releases

The updater verifies signed installers and must not be used without the matching signing key. A local private key was generated at `%USERPROFILE%\.tauri\berzh-reader.key`; keep it private and backed up. Add its contents as the GitHub Actions repository secret `TAURI_SIGNING_PRIVATE_KEY` before the first release push to `main`. Never commit or share the private key. The release workflow builds Windows installers and publishes `latest.json` plus the signatures the app needs.

`package.json` is the single source of the app version. To publish an update:

1. Change only the `version` in `package.json` to a new SemVer version, such as `0.2.0`.
2. Commit and push that change to `main` (or merge a pull request into `main`).
3. GitHub Actions synchronizes the Rust/Tauri versioned manifests, builds and signs the Windows installer, creates the matching `v0.2.0` GitHub release, and uploads the updater metadata. The release also includes a version-free `Berzh-Reader-Setup.exe` download at `https://github.com/devthanseemx/berzh-reader/releases/latest/download/Berzh-Reader-Setup.exe`.

For the first release, the first push to `main` publishes the current `package.json` version (`0.1.0`, released as `v0.1.0`) if no Berzh release tag exists yet. After that, the workflow skips pushes where the version did not change or the matching release tag already exists. No manual Git tag is required. `npm run tauri ...` runs the same version synchronization before local Tauri commands. In-app installation becomes available after the signed GitHub release is published.

Before the first release, add the contents of `%USERPROFILE%\.tauri\berzh-reader.key` as the repository Actions secret named `TAURI_SIGNING_PRIVATE_KEY` in GitHub **Settings → Secrets and variables → Actions**. Keep the key private and backed up; do not commit it. The public verification key is already configured in `src-tauri\tauri.conf.json`.

The Windows app is kept lean by Tauri's native shell, optimized Rust release settings, PDF.js worker rendering, loading only the active PDF, and rendering only nearby pages. The updater/release workflow adds no runtime dependency.
