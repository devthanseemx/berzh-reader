import { DocumentStore, type ReaderDocument } from "../documents/DocumentStore";
import { DocumentTabs } from "../documents/DocumentTabs";
import { PdfPasswordReason, PdfViewer } from "../pdf-viewer/PdfViewer";
import { errorMessage, requiredElement } from "../../shared/dom";

export class ReaderApp {
  private readonly store = new DocumentStore();
  private readonly fileInput = requiredElement<HTMLInputElement>("#file-input");
  private readonly tabs = new DocumentTabs(
    requiredElement<HTMLElement>("#document-tabs"),
    (id) => this.selectDocument(id),
    (id) => this.closeDocument(id),
  );
  private readonly canvas = requiredElement<HTMLCanvasElement>("#pdf-canvas");
  private readonly pageScroll = requiredElement<HTMLElement>("#page-scroll");
  private readonly viewer = new PdfViewer(this.canvas, this.pageScroll);
  private readonly activeFileTitle = requiredElement<HTMLElement>("#active-file-title");
  private readonly pageNumber = requiredElement<HTMLInputElement>("#page-number");
  private readonly pageCount = requiredElement<HTMLElement>("#page-count");
  private readonly zoomLevel = requiredElement<HTMLOutputElement>("#zoom-level");
  private readonly statusLabel = requiredElement<HTMLElement>("#status-label");
  private readonly pageStatus = requiredElement<HTMLElement>("#page-status");
  private readonly emptyState = requiredElement<HTMLElement>("#empty-state");
  private readonly loadingState = requiredElement<HTMLElement>("#loading-state");
  private readonly errorState = requiredElement<HTMLElement>("#error-state");
  private readonly errorMessage = requiredElement<HTMLElement>("#error-message");
  private readonly closeButton = requiredElement<HTMLButtonElement>("#close-document");
  private readonly toast = requiredElement<HTMLElement>("#status-toast");
  private readonly passwordDialog = requiredElement<HTMLDialogElement>("#password-dialog");
  private readonly passwordForm = requiredElement<HTMLFormElement>("#password-form");
  private readonly passwordInput = requiredElement<HTMLInputElement>("#password-input");
  private readonly passwordMessage = requiredElement<HTMLElement>("#password-message");
  private passwordResolver: ((password: string | null) => void) | null = null;
  private loadSequence = 0;
  private renderSequence = 0;
  private toastTimer = 0;
  private viewerReady = false;

  mount(): void {
    this.bindEvents();
    this.renderChrome();
  }

  private bindEvents(): void {
    this.fileInput.addEventListener("change", () => this.openSelectedFiles());
    this.pageNumber.addEventListener("change", () => this.goToEnteredPage());
    this.closeButton.addEventListener("click", () => {
      const active = this.store.active;
      if (active) {
        this.closeDocument(active.id);
      }
    });

    requiredElement<HTMLButtonElement>("#fit-width").addEventListener("click", () => {
      void this.fit("width");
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

  private openSelectedFiles(): void {
    const files = Array.from(this.fileInput.files ?? []);
    this.fileInput.value = "";
    const result = this.store.addFiles(files);

    if (result.added === 0) {
      this.showToast(files.length === 0 ? "" : "Choose PDF files to open.");
      return;
    }

    this.renderChrome();
    if (result.rejected > 0) {
      this.showToast(
        `${result.added} PDF${result.added === 1 ? "" : "s"} opened; ${result.rejected} non-PDF file${result.rejected === 1 ? "" : "s"} skipped.`,
      );
    }
    void this.openActiveDocument();
  }

  private selectDocument(id: string): void {
    if (id === this.store.activeId || !this.store.select(id)) {
      return;
    }
    this.renderChrome();
    void this.openActiveDocument();
  }

  private closeDocument(id: string): void {
    const previousActiveId = this.store.activeId;
    this.store.close(id);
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
  }

  private async openActiveDocument(): Promise<void> {
    const sequence = ++this.loadSequence;
    const active = this.store.active;
    if (!active) {
      this.showEmptyState();
      await this.viewer.clear();
      return;
    }

    this.showLoadingState(active.name);

    try {
      const pageCount = await this.viewer.open(active.file, (reason) =>
        this.requestPassword(reason),
      );
      if (sequence !== this.loadSequence || pageCount === null) {
        return;
      }

      this.store.update(active.id, { pageCount });
      this.pageScroll.hidden = false;
      this.loadingState.hidden = true;
      this.viewerReady = true;
      const scale =
        active.scale ?? (await this.viewer.getFitScale(active.page, "page"));
      if (sequence !== this.loadSequence) {
        return;
      }
      this.store.update(active.id, { scale });
      await this.renderPage(active, active.page, scale, sequence);
      this.statusLabel.textContent = "Ready";
      this.renderChrome();
    } catch (error) {
      if (sequence !== this.loadSequence) {
        return;
      }
      this.viewerReady = false;
      this.loadingState.hidden = true;
      this.pageScroll.hidden = true;
      this.emptyState.hidden = true;
      this.errorMessage.textContent = errorMessage(error);
      this.errorState.hidden = false;
      this.statusLabel.textContent = "Could not open PDF";
      this.pageStatus.textContent = active.name;
      this.renderChrome();
    }
  }

  private async renderPage(
    document: ReaderDocument,
    page: number,
    scale: number,
    loadSequence: number,
  ): Promise<void> {
    if (loadSequence !== this.loadSequence || this.store.activeId !== document.id) {
      return;
    }

    const renderSequence = ++this.renderSequence;
    await this.viewer.renderPage(page, scale);
    if (
      renderSequence !== this.renderSequence ||
      loadSequence !== this.loadSequence ||
      this.store.activeId !== document.id
    ) {
      return;
    }

    this.store.update(document.id, { page, scale });
    this.pageNumber.value = String(page);
    this.pageCount.textContent = String(document.pageCount);
    this.zoomLevel.value = `${Math.round(scale * 100)}%`;
    this.canvas.setAttribute(
      "aria-label",
      `${document.name}, page ${page} of ${document.pageCount}`,
    );
    this.pageStatus.textContent = `Page ${page} of ${document.pageCount} · ${document.name}`;
    this.pageScroll.hidden = false;
  }

  private async goToEnteredPage(): Promise<void> {
    const active = this.store.active;
    if (!active || !this.viewer.hasDocument) {
      return;
    }

    const page = Math.max(1, Math.min(active.pageCount, Number(this.pageNumber.value) || 1));
    try {
      await this.renderPage(active, page, active.scale ?? 1, this.loadSequence);
    } catch (error) {
      this.showToast(`Could not render page: ${errorMessage(error)}`);
    }
  }

  private async fit(mode: "page" | "width"): Promise<void> {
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
      await this.renderPage(active, active.page, scale, loadSequence);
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
    try {
      await this.renderPage(active, active.page, boundedScale, this.loadSequence);
    } catch (error) {
      this.showToast(`Could not zoom page: ${errorMessage(error)}`);
    }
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
    this.tabs.render(this.store.documents, this.store.activeId);
    this.activeFileTitle.textContent = active?.name ?? "";
    this.closeButton.hidden = !active;
    this.pageNumber.disabled = !active || !this.viewerReady || active.pageCount === 0;
    this.pageNumber.max = String(Math.max(1, active?.pageCount ?? 1));
    this.pageNumber.value = String(active?.page ?? 1);
    this.pageCount.textContent = active?.pageCount ? String(active.pageCount) : "—";
    this.zoomLevel.value = active?.scale ? `${Math.round(active.scale * 100)}%` : "100%";

    const controlsEnabled = Boolean(active && active.pageCount > 0 && this.viewerReady);
    for (const selector of [
      "#fit-width",
      "#fit-page",
      "#zoom-in",
      "#zoom-out",
      "#zoom-reset",
    ]) {
      requiredElement<HTMLButtonElement>(selector).disabled = !controlsEnabled;
    }
  }

  private showEmptyState(): void {
    this.viewerReady = false;
    this.renderSequence += 1;
    if (this.passwordDialog.open) {
      this.passwordDialog.close();
      this.resolvePassword(null);
    }
    this.emptyState.hidden = false;
    this.loadingState.hidden = true;
    this.errorState.hidden = true;
    this.pageScroll.hidden = true;
    this.statusLabel.textContent = "Berzh Reader";
    this.pageStatus.textContent = "Open a PDF to begin reading";
    this.activeFileTitle.textContent = "";
    this.renderChrome();
  }

  private showLoadingState(name: string): void {
    this.viewerReady = false;
    this.renderSequence += 1;
    if (this.passwordDialog.open) {
      this.passwordDialog.close();
      this.resolvePassword(null);
    }
    this.emptyState.hidden = true;
    this.loadingState.hidden = false;
    this.errorState.hidden = true;
    this.pageScroll.hidden = true;
    this.statusLabel.textContent = "Opening PDF";
    this.pageStatus.textContent = name;
    this.renderChrome();
  }

  private async handleShortcuts(event: KeyboardEvent): Promise<void> {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) {
      return;
    }

    const target = event.target;
    if (
      target instanceof HTMLInputElement &&
      target !== this.fileInput &&
      target.type !== "number"
    ) {
      return;
    }

    switch (event.key.toLowerCase()) {
      case "o":
        event.preventDefault();
        this.fileInput.click();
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
