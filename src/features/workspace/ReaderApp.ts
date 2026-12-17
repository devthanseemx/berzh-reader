import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow, type Window as TauriWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import packageJson from "../../../package.json";
import {
  DocumentStore,
  type AddFilesResult,
  type ReaderDocument,
} from "../documents/DocumentStore";
import { DocumentTabs } from "../documents/DocumentTabs";
import {
  PdfPasswordReason,
  PdfViewer,
  type PageLayout,
} from "../pdf-viewer/PdfViewer";
import { errorMessage, requiredElement } from "../../shared/dom";
import type { PdfSource } from "../../shared/PdfSource";

const CURRENT_VERSION = packageJson.version;
const LATEST_RELEASE_URL =
  "https://api.github.com/repos/devthanseemx/berzh-reader/releases/latest";

interface LatestRelease {
  tag_name: string;
  html_url: string;
}

export class ReaderApp {
  private readonly store = new DocumentStore();
  private readonly fileInput = requiredElement<HTMLInputElement>("#file-input");
  private readonly tabs = new DocumentTabs(
    requiredElement<HTMLElement>("#document-tabs"),
    (id) => this.selectDocument(id),
    (id) => this.closeDocument(id),
  );
  private readonly documentTabBar = requiredElement<HTMLElement>("#document-tab-bar");
  private readonly documentTabsElement = requiredElement<HTMLElement>("#document-tabs");
  private readonly tabScrollLeftButton =
    requiredElement<HTMLButtonElement>("#tabs-scroll-left");
  private readonly tabScrollRightButton =
    requiredElement<HTMLButtonElement>("#tabs-scroll-right");
  private readonly pageScroll = requiredElement<HTMLElement>("#page-scroll");
  private readonly readerControls = requiredElement<HTMLElement>("#reader-controls");
  private readonly moreOptionsButton =
    requiredElement<HTMLButtonElement>("#more-options-button");
  private readonly moreOptionsPanel =
    requiredElement<HTMLElement>("#reader-more-panel");
  private readonly appShell = requiredElement<HTMLElement>("#app-shell");
  private readonly fileDropTarget = requiredElement<HTMLElement>("#app-shell");
  private readonly dropOverlay = requiredElement<HTMLElement>("#drop-overlay");
  private readonly headerOpenButton =
    requiredElement<HTMLButtonElement>("#header-open-button");
  private readonly homeButton = requiredElement<HTMLButtonElement>("#home-button");
  private readonly preferencesButton =
    requiredElement<HTMLButtonElement>("#preferences-button");
  private readonly homePage = requiredElement<HTMLElement>("#home-page");
  private readonly preferencesPage =
    requiredElement<HTMLElement>("#preferences-page");
  private readonly readerPage = requiredElement<HTMLElement>("#reader-page");
  private readonly printButton = requiredElement<HTMLButtonElement>("#print-pdf");
  private readonly windowControls = requiredElement<HTMLElement>("#window-controls");
  private readonly maximizeIcon = requiredElement<SVGElement>("#maximize-icon");
  private readonly restoreIcon = requiredElement<SVGElement>("#restore-icon");
  private readonly appMenuButton = requiredElement<HTMLButtonElement>("#app-menu-button");
  private readonly appMenu = requiredElement<HTMLElement>("#app-menu");
  private readonly updateIndicator = requiredElement<HTMLElement>("#update-indicator");
  private readonly updateMessage = requiredElement<HTMLElement>("#update-message");
  private readonly updateProgress = requiredElement<HTMLElement>("#update-progress");
  private readonly updateProgressFill =
    requiredElement<HTMLElement>("#update-progress-fill");
  private readonly checkUpdatesButton = requiredElement<HTMLButtonElement>("#check-updates");
  private readonly downloadUpdateButton =
    requiredElement<HTMLButtonElement>("#download-update");
  private readonly startupSplash = requiredElement<HTMLElement>("#startup-splash");
  private readonly closeTabDialog =
    requiredElement<HTMLDialogElement>("#close-tab-dialog");
  private readonly closeTabForm =
    requiredElement<HTMLFormElement>("#close-tab-form");
  private readonly closeTabMessage =
    requiredElement<HTMLElement>("#close-tab-message");
  private readonly cancelCloseTabButton =
    requiredElement<HTMLButtonElement>("#cancel-close-tab");
  private readonly viewer = new PdfViewer(
    requiredElement<HTMLElement>("#page-list"),
    this.pageScroll,
    (error) => this.onPageRenderError(error),
  );
  private readonly pageNumber = requiredElement<HTMLInputElement>("#page-number");
  private readonly pageCount = requiredElement<HTMLElement>("#page-count");
  private readonly zoomLevel = requiredElement<HTMLOutputElement>("#zoom-level");
  private readonly pageStatus = requiredElement<HTMLElement>("#page-status");
  private readonly loadingState = requiredElement<HTMLElement>("#loading-state");
  private readonly errorState = requiredElement<HTMLElement>("#error-state");
  private readonly errorMessage = requiredElement<HTMLElement>("#error-message");
  private readonly toast = requiredElement<HTMLElement>("#status-toast");
  private readonly passwordDialog = requiredElement<HTMLDialogElement>("#password-dialog");
  private readonly passwordForm = requiredElement<HTMLFormElement>("#password-form");
  private readonly passwordInput = requiredElement<HTMLInputElement>("#password-input");
  private readonly passwordMessage = requiredElement<HTMLElement>("#password-message");
  private passwordResolver: ((password: string | null) => void) | null = null;
  private loadSequence = 0;
  private toastTimer = 0;
  private viewerReady = false;
  private printing = false;
  private dragDepth = 0;
  private autoScrollFrame = 0;
  private autoScrollLastTime = 0;
  private autoScrollEnabled = false;
  private pageLayout: PageLayout = "continuous";
  private activeWorkspacePage: "home" | "preferences" | "reader" = "home";
  private pageGuttersEnabled = true;
  private readModeEnabled = false;
  private pendingCloseId: string | null = null;
  private updateReleaseUrl: string | null = null;
  private availableUpdate: Update | null = null;
  private tabResizeObserver: ResizeObserver | null = null;
  private nativeWindow: TauriWindow | null = null;

  mount(): void {
    const startupTime = performance.now();
    this.bindEvents();
    this.bindReaderOptions();
    this.bindWindowControls();
    this.bindAppMenu();
    requiredElement<HTMLElement>("#app-version").textContent = `Version ${CURRENT_VERSION}`;
    void this.bindFileDrop();
    this.renderTabs();
    this.renderChrome();
    this.tabResizeObserver = new ResizeObserver(() => this.updateTabScrollControls());
    this.tabResizeObserver.observe(this.documentTabBar);
    this.documentTabsElement.addEventListener(
      "scroll",
      () => this.updateTabScrollControls(),
      { passive: true },
    );
    this.tabScrollLeftButton.addEventListener("click", () => this.scrollTabs(-1));
    this.tabScrollRightButton.addEventListener("click", () => this.scrollTabs(1));
    window.addEventListener("resize", () => this.updateTabScrollControls());
    this.dismissStartupSplash(startupTime);
    void this.openStartupFiles();
    void this.checkForUpdates();
  }

  private dismissStartupSplash(startupTime: number): void {
    const minimumDuration = 2000;
    window.setTimeout(() => {
      this.startupSplash.classList.add("is-dismissed");
      window.setTimeout(() => {
        this.startupSplash.hidden = true;
      }, 240);
    }, Math.max(0, minimumDuration - (performance.now() - startupTime)));
  }

  private bindEvents(): void {
    this.fileInput.addEventListener("change", () => this.openSelectedFiles());
    this.headerOpenButton.addEventListener("click", () => this.fileInput.click());
    this.homeButton.addEventListener("click", () => this.setWorkspacePage("home"));
    this.preferencesButton.addEventListener("click", () =>
      this.setWorkspacePage("preferences"),
    );
    this.pageNumber.addEventListener("change", () => this.goToEnteredPage());
    requiredElement<HTMLButtonElement>("#previous-page").addEventListener("click", () => {
      const target = this.viewer.previousPageTarget;
      if (target !== null) {
        this.goToPage(target);
      }
    });
    requiredElement<HTMLButtonElement>("#next-page").addEventListener("click", () => {
      const target = this.viewer.nextPageTarget;
      if (target !== null) {
        this.goToPage(target);
      }
    });

    requiredElement<HTMLButtonElement>("#fit-width").addEventListener("click", () => {
      void this.fit("width");
    });
    requiredElement<HTMLButtonElement>("#fit-height").addEventListener("click", () => {
      void this.fit("height");
    });
    requiredElement<HTMLButtonElement>("#fit-page").addEventListener("click", () => {
      void this.fit("page");
    });
    requiredElement<HTMLButtonElement>("#zoom-in").addEventListener("click", () => {
      void this.adjustZoom(1.2);
    });
    requiredElement<HTMLButtonElement>("#zoom-out").addEventListener("click", () => {
      void this.adjustZoom(1 / 1.2);
    });
    requiredElement<HTMLButtonElement>("#zoom-reset").addEventListener("click", () => {
      void this.setZoom(1);
    });
    requiredElement<HTMLButtonElement>("#retry-open").addEventListener("click", () => {
      void this.openActiveDocument();
    });
    this.printButton.addEventListener("click", () => {
      void this.printActiveDocument();
    });
    this.closeTabForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const id = this.pendingCloseId;
      this.closeTabDialog.close();
      this.pendingCloseId = null;
      if (id) {
        this.removeDocument(id);
      }
    });
    this.cancelCloseTabButton.addEventListener("click", () => {
      this.pendingCloseId = null;
      this.closeTabDialog.close();
    });
    this.closeTabDialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.pendingCloseId = null;
      this.closeTabDialog.close();
    });
    this.pageScroll.addEventListener(
      "wheel",
      (event) => {
        if (!event.ctrlKey) {
          return;
        }

        event.preventDefault();
        void this.adjustZoom(event.deltaY < 0 ? 1.1 : 1 / 1.1);
      },
      { passive: false },
    );

    this.passwordForm.addEventListener("submit", (event) => {
      event.preventDefault();
      this.passwordDialog.close();
      this.resolvePassword(this.passwordInput.value);
      this.passwordInput.value = "";
    });
    requiredElement<HTMLButtonElement>("#password-cancel").addEventListener("click", () => {
      this.passwordDialog.close();
      this.resolvePassword(null);
    });
    this.passwordDialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.passwordDialog.close();
      this.resolvePassword(null);
    });

    window.addEventListener("keydown", (event) => this.handleShortcuts(event));
  }

  private bindReaderOptions(): void {
    this.moreOptionsButton.addEventListener("click", () => {
      if (this.moreOptionsPanel.hidden) {
        this.openReaderOptions();
      } else {
        this.closeReaderOptions(true);
      }
    });

    document.addEventListener("click", (event) => {
      const target = event.target;
      if (
        target instanceof Node &&
        !this.moreOptionsPanel.contains(target) &&
        !this.moreOptionsButton.contains(target)
      ) {
        this.closeReaderOptions();
      }
    });

    for (const button of this.moreOptionsPanel.querySelectorAll<HTMLButtonElement>(
      "[data-page-layout]",
    )) {
      button.addEventListener("click", () => {
        const layout = button.dataset.pageLayout;
        if (layout === "continuous" || layout === "single" || layout === "two-page") {
          this.setPageLayout(layout);
        }
      });
    }

    requiredElement<HTMLButtonElement>("#first-page").addEventListener("click", () => {
      this.goToPage(1);
    });
    requiredElement<HTMLButtonElement>("#last-page").addEventListener("click", () => {
      const active = this.store.active;
      if (active) {
        this.goToPage(active.pageCount);
      }
    });
    requiredElement<HTMLButtonElement>("#auto-scroll").addEventListener("click", () => {
      if (this.autoScrollEnabled) {
        this.stopAutoScroll();
      } else {
        this.startAutoScroll();
      }
    });
    const pageGuttersInput = requiredElement<HTMLInputElement>("#page-gutters");
    pageGuttersInput.addEventListener("change", () => {
      this.pageGuttersEnabled = pageGuttersInput.checked;
      requiredElement<HTMLElement>("#page-list").classList.toggle(
        "page-list--no-gutters",
        !this.pageGuttersEnabled,
      );
      this.updateReaderOptions();
    });
    requiredElement<HTMLButtonElement>("#read-mode").addEventListener("click", () => {
      this.readModeEnabled = !this.readModeEnabled;
      this.appShell.classList.toggle("read-mode", this.readModeEnabled);
      this.updateReaderOptions();
    });
    requiredElement<HTMLButtonElement>("#fullscreen-mode").addEventListener("click", () => {
      void this.toggleFullscreen();
    });
    document.addEventListener("fullscreenchange", () => this.updateReaderOptions());
  }

  private openReaderOptions(): void {
    this.moreOptionsPanel.hidden = false;
    this.moreOptionsButton.setAttribute("aria-expanded", "true");
    this.updateReaderOptions();
    this.moreOptionsPanel
      .querySelector<HTMLButtonElement>("button:not(:disabled)")
      ?.focus();
  }

  private closeReaderOptions(returnFocus = false): void {
    if (this.moreOptionsPanel.hidden) {
      return;
    }

    this.moreOptionsPanel.hidden = true;
    this.moreOptionsButton.setAttribute("aria-expanded", "false");
    if (returnFocus) {
      this.moreOptionsButton.focus();
    }
  }

  private setWorkspacePage(page: "home" | "preferences"): void {
    this.activeWorkspacePage = page;
    this.stopAutoScroll();
    this.closeReaderOptions();
    this.closeAppMenu();
    this.renderChrome();
  }

  private renderWorkspacePage(): void {
    this.appShell.dataset.page = this.activeWorkspacePage;
    this.homePage.hidden = this.activeWorkspacePage !== "home";
    this.preferencesPage.hidden = this.activeWorkspacePage !== "preferences";
    this.readerPage.hidden = this.activeWorkspacePage !== "reader";
    this.readerControls.hidden =
      this.activeWorkspacePage !== "reader" || !this.viewerReady;

    if (this.activeWorkspacePage === "home") {
      this.homeButton.setAttribute("aria-current", "page");
      this.preferencesButton.removeAttribute("aria-current");
      this.pageStatus.textContent = this.store.active
        ? "Home"
        : "Open a PDF to begin reading";
    } else if (this.activeWorkspacePage === "preferences") {
      this.homeButton.removeAttribute("aria-current");
      this.preferencesButton.setAttribute("aria-current", "page");
      this.pageStatus.textContent = "Preferences";
    } else {
      this.homeButton.removeAttribute("aria-current");
      this.preferencesButton.removeAttribute("aria-current");
      const active = this.store.active;
      if (this.viewerReady && active) {
        this.pageStatus.textContent = `Page ${active.page} of ${active.pageCount}`;
      } else if (active && !this.loadingState.hidden) {
        this.pageStatus.textContent = "Opening PDF…";
      }
    }
  }

  private setPageLayout(layout: PageLayout): void {
    if (layout === this.pageLayout) {
      return;
    }

    this.pageLayout = layout;
    this.viewer.setPageLayout(layout);
    if (layout !== "continuous") {
      this.stopAutoScroll();
    }
    this.renderChrome();
  }

  private startAutoScroll(): void {
    if (!this.viewerReady || this.pageLayout !== "continuous") {
      return;
    }

    this.autoScrollEnabled = true;
    this.autoScrollLastTime = 0;
    this.updateReaderOptions();
    this.autoScrollFrame = window.requestAnimationFrame(this.advanceAutoScroll);
  }

  private stopAutoScroll(): void {
    this.autoScrollEnabled = false;
    this.autoScrollLastTime = 0;
    if (this.autoScrollFrame !== 0) {
      window.cancelAnimationFrame(this.autoScrollFrame);
      this.autoScrollFrame = 0;
    }
    this.updateReaderOptions();
  }

  private readonly advanceAutoScroll = (timestamp: number): void => {
    if (!this.autoScrollEnabled || this.pageLayout !== "continuous") {
      this.stopAutoScroll();
      return;
    }

    const elapsed = this.autoScrollLastTime
      ? Math.min(timestamp - this.autoScrollLastTime, 50)
      : 16;
    this.autoScrollLastTime = timestamp;
    const maxScroll = this.pageScroll.scrollHeight - this.pageScroll.clientHeight;
    if (maxScroll <= this.pageScroll.scrollTop + 1) {
      this.stopAutoScroll();
      return;
    }

    this.pageScroll.scrollTop = Math.min(maxScroll, this.pageScroll.scrollTop + elapsed * 0.035);
    this.autoScrollFrame = window.requestAnimationFrame(this.advanceAutoScroll);
  };

  private async toggleFullscreen(): Promise<void> {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch (error) {
      this.showToast(`Could not toggle full screen: ${errorMessage(error)}`);
    }
  }

  private updateReaderOptions(): void {
    for (const button of this.moreOptionsPanel.querySelectorAll<HTMLButtonElement>(
      "[data-page-layout]",
    )) {
      button.setAttribute("aria-pressed", String(button.dataset.pageLayout === this.pageLayout));
    }

    const active = this.store.active;
    requiredElement<HTMLButtonElement>("#first-page").disabled =
      !this.viewerReady || !active;
    requiredElement<HTMLButtonElement>("#last-page").disabled =
      !this.viewerReady || !active || active.pageCount === 0;

    const autoScrollButton = requiredElement<HTMLButtonElement>("#auto-scroll");
    autoScrollButton.disabled = !this.viewerReady || this.pageLayout !== "continuous";
    autoScrollButton.setAttribute("aria-pressed", String(this.autoScrollEnabled));
    autoScrollButton.textContent = this.autoScrollEnabled ? "Pause auto scroll" : "Start auto scroll";

    requiredElement<HTMLInputElement>("#page-gutters").checked = this.pageGuttersEnabled;
    const readModeButton = requiredElement<HTMLButtonElement>("#read-mode");
    readModeButton.setAttribute("aria-pressed", String(this.readModeEnabled));
    const fullscreenButton = requiredElement<HTMLButtonElement>("#fullscreen-mode");
    const fullscreen = document.fullscreenElement !== null;
    fullscreenButton.setAttribute("aria-pressed", String(fullscreen));
    fullscreenButton.textContent = fullscreen ? "Exit full screen" : "Enter full screen";
  }

  private bindWindowControls(): void {
    if (!isTauri()) {
      return;
    }

    this.nativeWindow = getCurrentWindow();
    this.windowControls.hidden = false;
    requiredElement<HTMLButtonElement>("#window-minimize").addEventListener("click", () => {
      void this.runWindowAction(() => this.nativeWindow!.minimize());
    });
    requiredElement<HTMLButtonElement>("#window-maximize").addEventListener("click", () => {
      void this.runWindowAction(async () => {
        await this.nativeWindow!.toggleMaximize();
        await this.updateWindowState();
      });
    });
    requiredElement<HTMLButtonElement>("#window-close").addEventListener("click", () => {
      void this.runWindowAction(() => this.nativeWindow!.close());
    });

    void this.updateWindowState();
    void this.nativeWindow
      .onResized(() => this.updateWindowState())
      .catch((error: unknown) => this.showToast(`Could not watch window state: ${errorMessage(error)}`));
  }

  private async runWindowAction(action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      this.showToast(`Could not control the window: ${errorMessage(error)}`);
    }
  }

  private async updateWindowState(): Promise<void> {
    if (!this.nativeWindow) {
      return;
    }

    try {
      const maximized = await this.nativeWindow.isMaximized();
      this.maximizeIcon.toggleAttribute("hidden", maximized);
      this.restoreIcon.toggleAttribute("hidden", !maximized);
      const button = requiredElement<HTMLButtonElement>("#window-maximize");
      button.setAttribute("aria-label", maximized ? "Restore window" : "Maximize window");
      button.title = maximized ? "Restore" : "Maximize";
    } catch (error) {
      this.showToast(`Could not read window state: ${errorMessage(error)}`);
    }
  }

  private bindAppMenu(): void {
    this.appMenuButton.addEventListener("click", () => {
      const open = this.appMenu.hidden;
      this.appMenu.hidden = !open;
      this.appMenuButton.setAttribute("aria-expanded", String(open));
      if (open) {
        this.checkUpdatesButton.focus();
      }
    });
    this.checkUpdatesButton.addEventListener("click", () => {
      void this.checkForUpdates();
    });
    this.downloadUpdateButton.addEventListener("click", () => {
      void this.installAvailableUpdate();
    });
    document.addEventListener("click", (event) => {
      const target = event.target;
      if (
        target instanceof Node &&
        !this.appMenu.contains(target) &&
        !this.appMenuButton.contains(target)
      ) {
        this.closeAppMenu();
      }
    });
  }

  private closeAppMenu(): void {
    this.appMenu.hidden = true;
    this.appMenuButton.setAttribute("aria-expanded", "false");
  }

  private async checkForUpdates(): Promise<void> {
    this.availableUpdate = null;
    this.updateReleaseUrl = null;
    this.checkUpdatesButton.disabled = true;
    this.downloadUpdateButton.hidden = true;
    this.updateMessage.hidden = false;
    this.updateMessage.textContent = "Checking for updates…";
    this.updateProgress.hidden = false;
    this.updateProgress.classList.add("is-indeterminate");
    this.updateProgressFill.style.width = "35%";
    this.updateProgress.removeAttribute("aria-valuenow");

    try {
      if (isTauri()) {
        this.availableUpdate = await check();
        if (this.availableUpdate) {
          this.setUpdateAvailable(this.availableUpdate.version, true);
        } else {
          this.setUpdateAvailable(null, true);
          this.updateMessage.textContent = `Berzh Reader ${CURRENT_VERSION} is up to date.`;
        }
        return;
      }

      const response = await fetch(LATEST_RELEASE_URL, {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (response.status === 404) {
        this.setUpdateAvailable(null, false);
        this.updateMessage.textContent = "No release has been published yet.";
        return;
      }
      if (!response.ok) {
        throw new Error(`Update check failed (${response.status}).`);
      }

      const release = (await response.json()) as Partial<LatestRelease>;
      if (typeof release.tag_name !== "string" || typeof release.html_url !== "string") {
        throw new Error("The latest release response was incomplete.");
      }
      const url = new URL(release.html_url);
      if (
        url.origin !== "https://github.com" ||
        !url.pathname.startsWith("/devthanseemx/berzh-reader/releases/")
      ) {
        throw new Error("The latest release URL was not trusted.");
      }

      if (this.compareVersions(release.tag_name, CURRENT_VERSION) > 0) {
        this.updateReleaseUrl = url.href;
        this.setUpdateAvailable(release.tag_name, false);
      } else {
        this.setUpdateAvailable(null, false);
        this.updateMessage.textContent = `Berzh Reader ${CURRENT_VERSION} is up to date.`;
      }
    } catch (error) {
      this.setUpdateAvailable(null, isTauri());
      this.updateMessage.textContent = `Could not check for updates: ${errorMessage(error)}`;
    } finally {
      this.checkUpdatesButton.disabled = false;
      this.updateProgress.hidden = true;
      this.updateProgress.classList.remove("is-indeterminate");
    }
  }

  private setUpdateAvailable(version: string | null, installable: boolean): void {
    const available = version !== null;
    this.updateIndicator.hidden = !available;
    this.appMenuButton.setAttribute(
      "aria-label",
      available
        ? "User account and updates, update available"
        : "User account and updates",
    );
    this.downloadUpdateButton.hidden = !available;
    this.downloadUpdateButton.textContent = installable
      ? "Install and restart"
      : "Open release page";
    if (available) {
      this.updateMessage.textContent = `Berzh Reader ${version} is available.`;
    }
  }

  private async installAvailableUpdate(): Promise<void> {
    if (!isTauri()) {
      await this.openUpdateRelease();
      return;
    }
    if (!this.availableUpdate) {
      this.updateMessage.textContent = "Check for updates before installing.";
      return;
    }

    const update = this.availableUpdate;
    this.downloadUpdateButton.disabled = true;
    this.checkUpdatesButton.disabled = true;
    this.updateProgress.hidden = false;
    this.updateProgress.classList.add("is-indeterminate");
    this.updateProgressFill.style.width = "35%";
    this.updateProgress.removeAttribute("aria-valuenow");
    this.updateMessage.textContent = `Downloading Berzh Reader ${update.version}…`;
    let downloaded = 0;
    let contentLength = 0;

    try {
      await update.downloadAndInstall((event) => {
        switch (event.event) {
          case "Started":
            contentLength = event.data.contentLength ?? 0;
            this.updateProgress.classList.toggle("is-indeterminate", contentLength === 0);
            break;
          case "Progress":
            downloaded += event.data.chunkLength;
            if (contentLength > 0) {
              const percent = Math.min(100, Math.round((downloaded / contentLength) * 100));
              this.updateProgress.classList.remove("is-indeterminate");
              this.updateProgressFill.style.width = `${percent}%`;
              this.updateProgress.setAttribute("aria-valuenow", String(percent));
              this.updateMessage.textContent = `Downloading update… ${percent}%`;
            }
            break;
          case "Finished":
            this.updateMessage.textContent = "Installing update and restarting…";
            break;
        }
      });
      this.updateMessage.textContent = "Update installed. Restarting Berzh Reader…";
      await relaunch();
    } catch (error) {
      this.updateMessage.textContent = `Could not install update: ${errorMessage(error)}`;
      this.downloadUpdateButton.disabled = false;
      this.checkUpdatesButton.disabled = false;
      this.updateProgress.hidden = true;
      this.updateProgress.classList.remove("is-indeterminate");
    }
  }

  private compareVersions(left: string, right: string): number {
    const parse = (version: string): number[] | null => {
      const match = version.match(/^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/i);
      return match ? match.slice(1).map(Number) : null;
    };
    const leftParts = parse(left);
    const rightParts = parse(right);
    if (!leftParts || !rightParts) {
      throw new Error("The release tag is not a valid version.");
    }

    for (let index = 0; index < 3; index += 1) {
      if (leftParts[index] !== rightParts[index]) {
        return leftParts[index] - rightParts[index];
      }
    }
    return 0;
  }

  private async openUpdateRelease(): Promise<void> {
    if (!this.updateReleaseUrl) {
      return;
    }
    try {
      if (isTauri()) {
        await openUrl(this.updateReleaseUrl);
      } else {
        window.open(this.updateReleaseUrl, "_blank", "noopener");
      }
    } catch (error) {
      this.updateMessage.textContent = `Could not open the release page: ${errorMessage(error)}`;
    }
  }

  private openSelectedFiles(): void {
    const files = Array.from(this.fileInput.files ?? []);
    this.fileInput.value = "";
    const previousActiveId = this.store.activeId;
    const result = this.store.addFiles(files);

    if (result.added === 0 && result.reused === 0) {
      this.showToast(files.length === 0 ? "" : "Choose PDF files to open.");
      return;
    }

    this.finishAddingFiles(result, previousActiveId);
  }

  private async openStartupFiles(): Promise<void> {
    if (!isTauri()) {
      return;
    }

    try {
      const paths = await invoke<string[]>("take_startup_files");
      if (paths.length > 0) {
        this.openDroppedPaths(paths);
      }
    } catch (error) {
      this.showToast(`Could not open startup PDF: ${errorMessage(error)}`);
    }
  }

  private async bindFileDrop(): Promise<void> {
    if (isTauri()) {
      try {
        await getCurrentWebview().onDragDropEvent((event) => {
          switch (event.payload.type) {
            case "enter":
            case "over":
              this.dropOverlay.hidden = false;
              break;
            case "leave":
              this.dropOverlay.hidden = true;
              break;
            case "drop":
              this.dropOverlay.hidden = true;
              void this.openDroppedPaths(event.payload.paths);
              break;
          }
        });
      } catch (error) {
        this.showToast(`Could not enable file drop: ${errorMessage(error)}`);
      }
      return;
    }

    this.bindBrowserFileDrop();
  }

  private bindBrowserFileDrop(): void {
    const hasFiles = (event: DragEvent) =>
      Array.from(event.dataTransfer?.types ?? []).includes("Files");

    this.fileDropTarget.addEventListener("dragenter", (event) => {
      if (!hasFiles(event)) {
        return;
      }
      event.preventDefault();
      this.dragDepth += 1;
      this.dropOverlay.hidden = false;
    });

    this.fileDropTarget.addEventListener("dragover", (event) => {
      if (!hasFiles(event)) {
        return;
      }
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "copy";
      }
    });

    this.fileDropTarget.addEventListener("dragleave", (event) => {
      if (!hasFiles(event)) {
        return;
      }
      this.dragDepth = Math.max(0, this.dragDepth - 1);
      if (this.dragDepth === 0) {
        this.dropOverlay.hidden = true;
      }
    });

    this.fileDropTarget.addEventListener("drop", (event) => {
      if (!hasFiles(event)) {
        return;
      }
      event.preventDefault();
      this.dragDepth = 0;
      this.dropOverlay.hidden = true;
      this.openDroppedFiles(Array.from(event.dataTransfer?.files ?? []));
    });
  }

  private openDroppedFiles(files: readonly File[]): void {
    const previousActiveId = this.store.activeId;
    const result = this.store.addFiles(files);
    this.finishAddingFiles(result, previousActiveId);
  }

  private openDroppedPaths(paths: readonly string[]): void {
    const previousActiveId = this.store.activeId;
    const sources: PdfSource[] = paths.map((path) => ({
      name: this.fileNameFromPath(path),
      identity: `path:${path.replace(/\//g, "\\").toLowerCase()}`,
      read: async () => {
        const bytes = await invoke<ArrayBuffer>("read_dropped_pdf", { path });
        return new Uint8Array(bytes);
      },
    }));
    const result = this.store.addSources(sources);
    this.finishAddingFiles(result, previousActiveId);
  }

  private finishAddingFiles(
    result: AddFilesResult,
    previousActiveId: string | null,
  ): void {
    if (result.added === 0 && result.reused === 0) {
      this.showToast("Drop one or more PDF files to open them.");
      return;
    }

    this.renderTabs();
    if (result.rejected > 0) {
      this.showToast(this.describeFileAdditions(result));
    }

    const activeId = this.store.activeId;
    if (activeId === null) {
      return;
    }
    if (activeId === previousActiveId) {
      this.selectDocument(activeId);
      return;
    }

    this.renderChrome();
    void this.openActiveDocument();
  }

  private describeFileAdditions(result: AddFilesResult): string {
    const messages: string[] = [];
    if (result.added > 0) {
      messages.push(`${result.added} PDF${result.added === 1 ? "" : "s"} opened`);
    }
    if (result.rejected > 0) {
      messages.push(
        `${result.rejected} non-PDF file${result.rejected === 1 ? "" : "s"} skipped`,
      );
    }
    return `${messages.join("; ")}.`;
  }

  private fileNameFromPath(path: string): string {
    return path.split(/[\\/]/).filter(Boolean).pop() ?? "Dropped document.pdf";
  }

  private selectDocument(id: string): void {
    if (id === this.store.activeId) {
      if (this.activeWorkspacePage !== "reader") {
        this.activeWorkspacePage = "reader";
        this.renderChrome();
      }
      return;
    }

    if (!this.store.select(id)) {
      return;
    }
    this.renderTabs();
    this.renderChrome();
    void this.openActiveDocument();
  }

  private closeDocument(id: string): void {
    const document = this.store.documents.find((item) => item.id === id);
    if (!document || this.closeTabDialog.open) {
      return;
    }

    this.pendingCloseId = id;
    this.closeTabMessage.textContent = `Close "${document.name}"? This tab will be removed.`;
    this.closeTabDialog.showModal();
    this.cancelCloseTabButton.focus();
  }

  private removeDocument(id: string): void {
    const previousActiveId = this.store.activeId;
    this.store.close(id);
    this.renderTabs();
    this.renderChrome();

    if (previousActiveId !== this.store.activeId) {
      if (this.store.active) {
        void this.openActiveDocument();
      } else {
        this.loadSequence += 1;
        this.showEmptyState();
        void this.viewer.clear();
      }
    }
    document.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus();
  }

  private async openActiveDocument(): Promise<void> {
    this.stopAutoScroll();
    const sequence = ++this.loadSequence;
    const active = this.store.active;
    if (!active) {
      this.showEmptyState();
      await this.viewer.clear();
      return;
    }

    this.showLoadingState();

    try {
      const pageCount = await this.viewer.open(active.source, (reason) =>
        this.requestPassword(reason),
      );
      if (sequence !== this.loadSequence || pageCount === null) {
        return;
      }

      this.store.update(active.id, { pageCount });
      this.pageScroll.hidden = false;
      this.loadingState.hidden = true;
      const scale =
        active.scale ?? (await this.viewer.getFitScale(active.page, "page"));
      if (sequence !== this.loadSequence) {
        return;
      }
      this.store.update(active.id, { pageCount, scale });
      this.viewer.initializePages(pageCount, scale, (page) =>
        this.onVisiblePageChanged(page),
      );
      this.viewerReady = true;
      this.readerControls.hidden = false;
      this.viewer.goToPage(active.page);
      this.updatePageState(active, active.page, scale);
      this.renderChrome();
    } catch (error) {
      if (sequence !== this.loadSequence) {
        return;
      }
      this.viewerReady = false;
      this.readerControls.hidden = true;
      this.loadingState.hidden = true;
      this.pageScroll.hidden = true;
      this.errorMessage.textContent = errorMessage(error);
      this.errorState.hidden = false;
      this.pageStatus.textContent = "";
      this.renderChrome();
    }
  }

  private updatePageState(
    document: ReaderDocument,
    page: number,
    scale: number,
  ): void {
    if (this.store.activeId !== document.id) {
      return;
    }

    this.store.update(document.id, { page, scale });
    this.pageNumber.value = String(page);
    this.pageCount.textContent = String(document.pageCount);
    this.zoomLevel.value = `${Math.round(scale * 100)}%`;
    this.pageStatus.textContent = `Page ${page} of ${document.pageCount}`;
    this.renderChrome();
  }

  private onVisiblePageChanged(page: number): void {
    const active = this.store.active;
    if (!active) {
      return;
    }

    this.updatePageState(active, page, active.scale ?? 1);
  }

  private onPageRenderError(error: unknown): void {
    this.showToast(`Could not render PDF page: ${errorMessage(error)}`);
  }

  private async printActiveDocument(): Promise<void> {
    if (!this.viewerReady || !this.viewer.hasDocument) {
      this.showToast("Open a PDF before printing.");
      return;
    }

    this.printing = true;
    this.renderChrome();
    this.showToast("Preparing the PDF for printing…");
    try {
      await this.viewer.printDocument();
    } catch (error) {
      this.showToast(`Could not print PDF: ${errorMessage(error)}`);
    } finally {
      this.printing = false;
      this.renderChrome();
    }
  }

  private async goToEnteredPage(): Promise<void> {
    const active = this.store.active;
    if (!active || !this.viewer.hasDocument) {
      return;
    }

    const page = Math.max(1, Math.min(active.pageCount, Number(this.pageNumber.value) || 1));
    this.goToPage(page);
  }

  private goToPage(page: number): void {
    const active = this.store.active;
    if (!active || !this.viewerReady) {
      return;
    }

    this.viewer.goToPage(page);
    this.updatePageState(active, Math.max(1, Math.min(active.pageCount, page)), active.scale ?? 1);
  }

  private async fit(mode: "page" | "width" | "height"): Promise<void> {
    const active = this.store.active;
    if (!active || !this.viewer.hasDocument) {
      return;
    }

    const loadSequence = this.loadSequence;
    try {
      const scale = await this.viewer.getFitScale(active.page, mode);
      if (loadSequence !== this.loadSequence || this.store.activeId !== active.id) {
        return;
      }
      this.viewer.setScale(scale);
      this.updatePageState(active, this.viewer.pageNumber, scale);
    } catch (error) {
      this.showToast(`Could not resize page: ${errorMessage(error)}`);
    }
  }

  private async adjustZoom(factor: number): Promise<void> {
    const active = this.store.active;
    if (!active) {
      return;
    }
    await this.setZoom((active.scale ?? 1) * factor);
  }

  private async setZoom(scale: number): Promise<void> {
    const active = this.store.active;
    if (!active || !this.viewer.hasDocument) {
      return;
    }

    const boundedScale = Math.max(0.25, Math.min(4, scale));
    this.viewer.setScale(boundedScale);
    this.updatePageState(active, this.viewer.pageNumber, boundedScale);
  }

  private requestPassword(reason: number): Promise<string | null> {
    if (this.passwordResolver) {
      this.passwordDialog.close();
      this.resolvePassword(null);
    }

    this.passwordMessage.textContent =
      reason === PdfPasswordReason.INCORRECT_PASSWORD
        ? "That password did not work. Try again."
        : "Enter the password to continue.";
    this.passwordInput.value = "";
    this.passwordDialog.showModal();
    this.passwordInput.focus();

    return new Promise((resolve) => {
      this.passwordResolver = resolve;
    });
  }

  private resolvePassword(password: string | null): void {
    const resolve = this.passwordResolver;
    this.passwordResolver = null;
    resolve?.(password);
  }

  private renderChrome(): void {
    const active = this.store.active;
    this.pageNumber.disabled = !active || !this.viewerReady || active.pageCount === 0;
    this.pageNumber.max = String(Math.max(1, active?.pageCount ?? 1));
    this.pageNumber.value = String(active?.page ?? 1);
    this.pageCount.textContent = active?.pageCount ? String(active.pageCount) : "—";
    this.zoomLevel.value = active?.scale ? `${Math.round(active.scale * 100)}%` : "100%";

    const controlsEnabled = Boolean(active && active.pageCount > 0 && this.viewerReady);
    this.printButton.disabled = !controlsEnabled || this.printing;
    for (const selector of [
      "#fit-width",
      "#fit-height",
      "#fit-page",
      "#zoom-in",
      "#zoom-out",
      "#zoom-reset",
    ]) {
      requiredElement<HTMLButtonElement>(selector).disabled = !controlsEnabled;
    }
    requiredElement<HTMLButtonElement>("#previous-page").disabled =
      !controlsEnabled || this.viewer.previousPageTarget === null;
    requiredElement<HTMLButtonElement>("#next-page").disabled =
      !controlsEnabled || this.viewer.nextPageTarget === null;
    this.updateReaderOptions();
    this.renderWorkspacePage();
  }

  private renderTabs(): void {
    this.tabs.render(this.store.documents, this.store.activeId);
    this.documentTabBar.hidden = this.store.documents.length === 0;
    this.tabs.scrollActiveTabIntoView();
    this.updateTabScrollControls();
    window.requestAnimationFrame(() => {
      this.tabs.scrollActiveTabIntoView();
      this.updateTabScrollControls();
    });
  }

  private scrollTabs(direction: -1 | 1): void {
    this.documentTabsElement.scrollBy({
      left: direction * Math.max(180, this.documentTabsElement.clientWidth * 0.72),
      behavior: "smooth",
    });
  }

  private updateTabScrollControls(): void {
    const maxScroll = this.documentTabsElement.scrollWidth - this.documentTabsElement.clientWidth;
    const hasOverflow = !this.documentTabBar.hidden && maxScroll > 1;
    this.tabScrollLeftButton.hidden = !hasOverflow;
    this.tabScrollRightButton.hidden = !hasOverflow;
    this.tabScrollLeftButton.disabled = !hasOverflow || this.documentTabsElement.scrollLeft <= 1;
    this.tabScrollRightButton.disabled =
      !hasOverflow || this.documentTabsElement.scrollLeft >= maxScroll - 1;
  }

  private showEmptyState(): void {
    this.viewerReady = false;
    this.activeWorkspacePage = "home";
    this.readerControls.hidden = true;
    if (this.passwordDialog.open) {
      this.passwordDialog.close();
      this.resolvePassword(null);
    }
    this.loadingState.hidden = true;
    this.errorState.hidden = true;
    this.pageScroll.hidden = true;
    this.pageStatus.textContent = "Open a PDF to begin reading";
    this.renderChrome();
  }

  private showLoadingState(): void {
    this.viewerReady = false;
    this.activeWorkspacePage = "reader";
    if (this.passwordDialog.open) {
      this.passwordDialog.close();
      this.resolvePassword(null);
    }
    this.loadingState.hidden = false;
    this.errorState.hidden = true;
    this.readerControls.hidden = true;
    this.pageScroll.hidden = true;
    this.pageStatus.textContent = "Opening PDF…";
    this.renderChrome();
  }

  private async handleShortcuts(event: KeyboardEvent): Promise<void> {
    if (event.key === "Escape") {
      if (document.fullscreenElement) {
        event.preventDefault();
        this.closeReaderOptions();
        await this.toggleFullscreen();
        return;
      }
      if (!this.moreOptionsPanel.hidden) {
        event.preventDefault();
        this.closeReaderOptions(true);
        return;
      }
      if (this.readModeEnabled) {
        event.preventDefault();
        this.readModeEnabled = false;
        this.appShell.classList.remove("read-mode");
        this.updateReaderOptions();
        return;
      }
    }

    const target = event.target;
    const isPrintShortcut =
      (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "p";
    if (target instanceof HTMLInputElement && target !== this.fileInput && !isPrintShortcut) {
      return;
    }

    if (!event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.key === "PageDown" || event.key === "ArrowDown") {
        event.preventDefault();
        const nextPage = this.viewer.nextPageTarget;
        if (nextPage !== null) {
          this.goToPage(nextPage);
        }
      } else if (event.key === "PageUp" || event.key === "ArrowUp") {
        event.preventDefault();
        const previousPage = this.viewer.previousPageTarget;
        if (previousPage !== null) {
          this.goToPage(previousPage);
        }
      }
      return;
    }

    if (!(event.ctrlKey || event.metaKey) || event.altKey) {
      return;
    }

    if (event.key === "PageDown" || event.key === "ArrowDown") {
      event.preventDefault();
      const nextPage = this.viewer.nextPageTarget;
      if (nextPage !== null) {
        this.goToPage(nextPage);
      }
      return;
    }
    if (event.key === "PageUp" || event.key === "ArrowUp") {
      event.preventDefault();
      const previousPage = this.viewer.previousPageTarget;
      if (previousPage !== null) {
        this.goToPage(previousPage);
      }
      return;
    }

    switch (event.key.toLowerCase()) {
      case "o":
        event.preventDefault();
        this.fileInput.click();
        break;
      case "p":
        event.preventDefault();
        void this.printActiveDocument();
        break;
      case "w": {
        event.preventDefault();
        const active = this.store.active;
        if (active) {
          this.closeDocument(active.id);
        }
        break;
      }
      case "+":
      case "=":
        event.preventDefault();
        await this.adjustZoom(1.2);
        break;
      case "-":
        event.preventDefault();
        await this.adjustZoom(1 / 1.2);
        break;
      case "0":
        event.preventDefault();
        await this.setZoom(1);
        break;
    }
  }

  private showToast(message: string): void {
    window.clearTimeout(this.toastTimer);
    this.toast.textContent = message;
    this.toast.hidden = message.length === 0;
    if (message) {
      this.toastTimer = window.setTimeout(() => {
        this.toast.hidden = true;
      }, 4500);
    }
  }
}
