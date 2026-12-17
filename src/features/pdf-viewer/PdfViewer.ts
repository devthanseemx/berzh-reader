import {
  GlobalWorkerOptions,
  PasswordResponses,
  getDocument,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type RenderTask,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { PdfSource } from "../../shared/PdfSource";

GlobalWorkerOptions.workerSrc = workerUrl;

export type PasswordPrompt = (reason: number) => Promise<string | null>;
export type PageLayout = "continuous" | "single" | "two-page";

type FitMode = "page" | "width" | "height";

export class PdfViewer {
  private document: PDFDocumentProxy | null = null;
  private loadingTask: PDFDocumentLoadingTask | null = null;
  private readonly frames: HTMLElement[] = [];
  private readonly pageSeparators: HTMLElement[] = [];
  private readonly renderTasks = new Map<number, RenderTask>();
  private readonly renderingPages = new Map<number, number>();
  private readonly renderedPages = new Set<number>();
  private wantedPages = new Set<number>();
  private loadSequence = 0;
  private renderSequence = 0;
  private currentPage = 1;
  private renderScale = 1;
  private pageLayout: PageLayout = "continuous";
  private scrollFrame = 0;
  private pageWheelTimer = 0;
  private pageWheelDelta = 0;
  private onPageChange: (pageNumber: number) => void = () => {};
  private readonly scrollHandler = () => this.scheduleViewportUpdate();
  private readonly pageWheelHandler = (event: WheelEvent) => {
    if (this.pageLayout === "continuous" || event.ctrlKey || !this.document) {
      return;
    }

    const direction = Math.sign(event.deltaY);
    if (direction === 0) {
      return;
    }

    const maxScroll = this.scrollContainer.scrollHeight - this.scrollContainer.clientHeight;
    const canScrollWithinPage =
      direction > 0
        ? this.scrollContainer.scrollTop < maxScroll - 1
        : this.scrollContainer.scrollTop > 1;
    if (canScrollWithinPage) {
      this.clearPageWheelNavigation();
      return;
    }

    event.preventDefault();
    this.pageWheelDelta += event.deltaY;
    window.clearTimeout(this.pageWheelTimer);
    this.pageWheelTimer = window.setTimeout(() => {
      const delta = this.pageWheelDelta;
      this.pageWheelDelta = 0;
      this.pageWheelTimer = 0;
      if (Math.abs(delta) < 30) {
        return;
      }

      const target = delta > 0 ? this.nextPageTarget : this.previousPageTarget;
      if (target !== null) {
        this.goToPage(target);
      }
    }, 160);
  };

  constructor(
    private readonly pageList: HTMLElement,
    private readonly scrollContainer: HTMLElement,
    private readonly onRenderError: (error: unknown) => void,
  ) {
    this.scrollContainer.addEventListener("scroll", this.scrollHandler, { passive: true });
    this.scrollContainer.addEventListener("wheel", this.pageWheelHandler, { passive: false });
  }

  get hasDocument(): boolean {
    return this.document !== null;
  }

  get pageNumber(): number {
    return this.currentPage;
  }

  get previousPageTarget(): number | null {
    if (this.frames.length === 0) {
      return null;
    }

    if (this.pageLayout === "two-page") {
      const spreadStart = Math.floor((this.currentPage - 1) / 2) * 2 + 1;
      return spreadStart > 2 ? spreadStart - 2 : null;
    }

    return this.currentPage > 1 ? this.currentPage - 1 : null;
  }

  get nextPageTarget(): number | null {
    if (this.frames.length === 0) {
      return null;
    }

    if (this.pageLayout === "two-page") {
      const spreadStart = Math.floor((this.currentPage - 1) / 2) * 2 + 1;
      const nextSpreadStart = spreadStart + 2;
      return nextSpreadStart <= this.frames.length ? nextSpreadStart : null;
    }

    return this.currentPage < this.frames.length ? this.currentPage + 1 : null;
  }

  async open(source: PdfSource, requestPassword: PasswordPrompt): Promise<number | null> {
    const sequence = ++this.loadSequence;
    await this.disposeCurrentDocument();
    if (sequence !== this.loadSequence) {
      return null;
    }

    const data = await source.read();
    if (sequence !== this.loadSequence) {
      return null;
    }

    const task = getDocument({ data });
    this.loadingTask = task;
    task.onPassword = (
      updatePassword: (password: string) => void,
      reason: number,
    ) => {
      void requestPassword(reason).then((password) => {
        if (sequence !== this.loadSequence || password === null) {
          void task.destroy();
          return;
        }
        updatePassword(password);
      });
    };

    const document = await task.promise;
    if (sequence !== this.loadSequence) {
      await task.destroy();
      return null;
    }

    this.document = document;
    this.currentPage = 1;
    this.pageList.replaceChildren();
    return document.numPages;
  }

  initializePages(
    pageCount: number,
    scale: number,
    onPageChange: (pageNumber: number) => void,
  ): void {
    this.cancelAllRenders();
    this.renderSequence += 1;
    this.renderingPages.clear();
    this.frames.length = 0;
    this.pageSeparators.length = 0;
    this.renderedPages.clear();
    this.wantedPages.clear();
    this.pageList.replaceChildren();
    this.renderScale = this.clampScale(scale);
    this.currentPage = 1;
    this.onPageChange = onPageChange;

    const fragment = document.createDocumentFragment();
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const frame = document.createElement("section");
      frame.className = "pdf-page-frame";
      frame.setAttribute("role", "group");
      frame.setAttribute("aria-label", `Page ${pageNumber} of ${pageCount}`);
      frame.dataset.page = String(pageNumber);
      this.setPlaceholderSize(frame);
      this.frames.push(frame);
      fragment.append(frame);
      if (pageNumber < pageCount) {
        const separator = document.createElement("div");
        separator.className = "page-gutter-separator";
        separator.setAttribute("aria-hidden", "true");
        separator.style.width = frame.style.width;
        this.pageSeparators.push(separator);
        fragment.append(separator);
      }
    }
    this.pageList.append(fragment);
    this.applyPageLayout();
    this.scheduleViewportUpdate();
  }

  setPageLayout(layout: PageLayout): void {
    if (layout === this.pageLayout) {
      return;
    }

    this.clearPageWheelNavigation();
    this.pageLayout = layout;
    this.applyPageLayout();
    if (this.frames.length === 0) {
      return;
    }

    if (layout === "continuous") {
      const frame = this.frames[this.currentPage - 1];
      this.scrollContainer.scrollTo({
        top: Math.max(0, this.pageList.offsetTop + frame.offsetTop - 24),
        behavior: "auto",
      });
    } else {
      this.scrollContainer.scrollTo({ top: 0, left: 0, behavior: "auto" });
    }
    this.scheduleViewportUpdate();
  }

  async getFitScale(pageNumber: number, mode: FitMode): Promise<number> {
    if (!this.document) {
      return 1;
    }

    const page = await this.document.getPage(pageNumber);
    const pageSize = page.getViewport({ scale: 1 });
    const availableWidth = Math.max(1, this.scrollContainer.clientWidth - 64);
    const availableHeight = Math.max(1, this.scrollContainer.clientHeight - 48);
    const widthScale = availableWidth / pageSize.width;
    const scale =
      mode === "width"
        ? widthScale
        : mode === "height"
          ? availableHeight / pageSize.height
          : Math.min(widthScale, availableHeight / pageSize.height);

    return this.clampScale(scale);
  }

  goToPage(pageNumber: number): void {
    if (!this.document || this.frames.length === 0) {
      return;
    }

    this.clearPageWheelNavigation();
    const page = Math.max(1, Math.min(this.frames.length, pageNumber));
    const frame = this.frames[page - 1];
    this.currentPage = page;
    this.applyPageLayout();
    this.onPageChange(page);
    if (this.pageLayout === "continuous") {
      this.scrollContainer.scrollTo({
        top: Math.max(0, this.pageList.offsetTop + frame.offsetTop - 24),
        behavior: "auto",
      });
    } else {
      this.scrollContainer.scrollTo({ top: 0, left: 0, behavior: "auto" });
    }
    this.scheduleViewportUpdate();
  }

  setScale(scale: number): void {
    if (!this.document || this.frames.length === 0) {
      return;
    }

    const nextScale = this.clampScale(scale);
    if (Math.abs(nextScale - this.renderScale) < 0.001) {
      return;
    }

    const previousScale = this.renderScale;
    const activeFrame = this.frames[this.currentPage - 1];
    const frameOffset =
      activeFrame.getBoundingClientRect().top -
      this.scrollContainer.getBoundingClientRect().top;

    this.renderSequence += 1;
    this.cancelAllRenders();
    this.renderingPages.clear();
    this.wantedPages.clear();
    this.renderedPages.clear();
    this.renderScale = nextScale;
    const scaleRatio = nextScale / previousScale;
    for (let index = 0; index < this.frames.length; index += 1) {
      const frame = this.frames[index];
      const width = Number.parseFloat(frame.style.width) || 612 * previousScale;
      const height = Number.parseFloat(frame.style.height) || 792 * previousScale;
      frame.style.width = `${Math.ceil(width * scaleRatio)}px`;
      frame.style.height = `${Math.ceil(height * scaleRatio)}px`;
      const separator = this.pageSeparators[index];
      if (separator) {
        separator.style.width = frame.style.width;
      }

      const canvas = frame.querySelector<HTMLCanvasElement>(".pdf-page-canvas");
      if (canvas) {
        const canvasScale = Number(canvas.dataset.renderScale) || previousScale;
        canvas.style.transform = `scale(${nextScale / canvasScale})`;
      }
    }

    const updatedActiveFrame = this.frames[this.currentPage - 1];
    this.scrollContainer.scrollTop =
      this.pageList.offsetTop + updatedActiveFrame.offsetTop - frameOffset;
    this.scheduleViewportUpdate();
  }

  async printDocument(): Promise<void> {
    const pdfDocument = this.document;
    const sequence = this.loadSequence;
    if (!pdfDocument) {
      throw new Error("Open a PDF before printing.");
    }

    const printFrame = document.createElement("iframe");
    printFrame.className = "pdf-print-frame";
    printFrame.title = "PDF print document";
    printFrame.setAttribute("aria-hidden", "true");
    document.body.append(printFrame);

    const printDocument = printFrame.contentDocument;
    const printWindow = printFrame.contentWindow;
    if (!printDocument || !printWindow) {
      printFrame.remove();
      throw new Error("Could not prepare the PDF print document.");
    }

    printDocument.open();
    printDocument.write(`<!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8">
          <title>Print PDF</title>
          <style>
            @page { size: portrait; margin: 0.3in; }
            html, body { margin: 0; padding: 0; background: #fff; }
            .print-page {
              display: flex;
              width: 100%;
              height: 10.4in;
              align-items: center;
              justify-content: center;
              break-after: page;
              page-break-after: always;
            }
            .print-page:last-child { break-after: auto; page-break-after: auto; }
            .print-page img {
              display: block;
              max-width: 100%;
              max-height: 100%;
              object-fit: contain;
            }
          </style>
        </head>
        <body></body>
      </html>`);
    printDocument.close();

    const imageUrls: string[] = [];
    let cleanupTimer = 0;
    const cleanup = () => {
      window.clearTimeout(cleanupTimer);
      for (const url of imageUrls) {
        URL.revokeObjectURL(url);
      }
      printFrame.remove();
    };

    try {
      for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
        if (sequence !== this.loadSequence || pdfDocument !== this.document) {
          throw new Error("The active PDF changed while preparing it for printing.");
        }

        const page = await pdfDocument.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 2 });
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) {
          throw new Error(`Could not prepare page ${pageNumber} for printing.`);
        }

        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({
          canvas,
          canvasContext: context,
          viewport,
          background: "#ffffff",
        }).promise;

        const imageBlob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((blob) => {
            if (blob) {
              resolve(blob);
            } else {
              reject(new Error(`Could not encode page ${pageNumber} for printing.`));
            }
          }, "image/png");
        });
        const imageUrl = URL.createObjectURL(imageBlob);
        imageUrls.push(imageUrl);

        const pageContainer = printDocument.createElement("div");
        pageContainer.className = "print-page";
        const image = printDocument.createElement("img");
        image.src = imageUrl;
        image.alt = `Page ${pageNumber}`;
        image.style.aspectRatio = `${viewport.width} / ${viewport.height}`;
        pageContainer.append(image);
        printDocument.body.append(pageContainer);
        page.cleanup();
      }

      await Promise.all(
        Array.from(printDocument.images, (image) => image.decode()),
      );
      await new Promise<void>((resolve) => {
        printWindow.requestAnimationFrame(() => resolve());
      });

      printWindow.addEventListener("afterprint", cleanup, { once: true });
      cleanupTimer = window.setTimeout(cleanup, 120_000);
      printWindow.focus();
      printWindow.print();
    } catch (error) {
      cleanup();
      throw error;
    }
  }

  clear(): Promise<void> {
    this.clearPageWheelNavigation();
    this.loadSequence += 1;
    return this.disposeCurrentDocument();
  }

  private async disposeCurrentDocument(): Promise<void> {
    this.clearPageWheelNavigation();
    this.renderSequence += 1;
    await this.cancelAllRenders();

    const loadingTask = this.loadingTask;
    this.loadingTask = null;
    this.document = null;
    this.frames.length = 0;
    this.pageSeparators.length = 0;
    this.renderingPages.clear();
    this.renderedPages.clear();
    this.wantedPages.clear();
    this.pageList.replaceChildren();

    if (loadingTask) {
      await loadingTask.destroy();
    }
  }

  private async cancelAllRenders(): Promise<void> {
    const tasks = [...this.renderTasks.entries()];
    this.renderTasks.clear();
    for (const [, task] of tasks) {
      task.cancel();
    }

    await Promise.all(
      tasks.map(async ([, task]) => {
        try {
          await task.promise;
        } catch (error) {
          if (!this.isRenderCancellation(error)) {
            this.onRenderError(error);
          }
        }
      }),
    );
  }

  private scheduleViewportUpdate(): void {
    if (this.scrollFrame !== 0) {
      return;
    }

    this.scrollFrame = window.requestAnimationFrame(() => {
      this.scrollFrame = 0;
      this.updateViewport();
    });
  }

  private updateViewport(): void {
    if (!this.document || this.frames.length === 0) {
      return;
    }

    let keep: Set<number>;
    if (this.pageLayout === "continuous") {
      const scrollTop = this.scrollContainer.scrollTop;
      const viewportHeight = this.scrollContainer.clientHeight;
      const center = scrollTop + viewportHeight / 2;
      const page = this.findPageAtOffset(center);
      if (page !== this.currentPage) {
        this.currentPage = page;
        this.onPageChange(page);
      }

      const buffer = Math.max(160, viewportHeight * 0.65);
      const renderTop = Math.max(0, scrollTop - buffer);
      const renderBottom = scrollTop + viewportHeight + buffer;
      const first = this.findFirstFrameEndingAfter(renderTop);
      const last = this.findFirstFrameStartingAfter(renderBottom);
      keep = new Set<number>();
      for (let index = first; index < Math.min(this.frames.length, last + 1); index += 1) {
        keep.add(index + 1);
      }
    } else {
      keep = this.visiblePageNumbers();
    }

    this.wantedPages = keep;
    for (const pageNumber of keep) {
      void this.renderPage(pageNumber);
    }

    for (const [pageNumber, task] of this.renderTasks) {
      if (!keep.has(pageNumber)) {
        task.cancel();
        this.renderTasks.delete(pageNumber);
        this.frames[pageNumber - 1]?.replaceChildren();
      }
    }
    for (const pageNumber of this.renderedPages) {
      if (!keep.has(pageNumber)) {
        this.renderedPages.delete(pageNumber);
        this.frames[pageNumber - 1]?.replaceChildren();
      }
    }
  }

  private async renderPage(pageNumber: number): Promise<void> {
    const document = this.document;
    const frame = this.frames[pageNumber - 1];
    const sequence = this.renderSequence;
    if (
      !document ||
      !frame ||
      sequence !== this.renderSequence ||
      this.renderTasks.has(pageNumber) ||
      this.renderingPages.has(pageNumber) ||
      this.renderedPages.has(pageNumber)
    ) {
      return;
    }

    this.renderingPages.set(pageNumber, sequence);
    try {
      const page = await document.getPage(pageNumber);
      if (
        sequence !== this.renderSequence ||
        document !== this.document ||
        frame !== this.frames[pageNumber - 1] ||
        !this.wantedPages.has(pageNumber)
      ) {
        return;
      }

      const viewport = page.getViewport({ scale: this.renderScale });
      const outputScale = Math.min(window.devicePixelRatio || 1, 2);
      const canvas = globalThis.document.createElement("canvas");
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) {
        throw new Error("Could not create a canvas for PDF rendering.");
      }

      canvas.className = "pdf-page-canvas";
      canvas.width = Math.ceil(viewport.width * outputScale);
      canvas.height = Math.ceil(viewport.height * outputScale);
      canvas.style.width = `${Math.ceil(viewport.width)}px`;
      canvas.style.height = `${Math.ceil(viewport.height)}px`;
      canvas.setAttribute("aria-label", `PDF page ${pageNumber}`);
      canvas.dataset.renderScale = String(this.renderScale);

      const task = page.render({
        canvas,
        canvasContext: context,
        viewport,
        transform: outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0],
        background: "#ffffff",
      });
      this.renderTasks.set(pageNumber, task);

      try {
        await task.promise;
      } catch (error) {
        if (sequence !== this.renderSequence || !this.isRenderCancellation(error)) {
          throw error;
        }
      } finally {
        if (this.renderTasks.get(pageNumber) === task) {
          this.renderTasks.delete(pageNumber);
        }
      }

      if (
        sequence === this.renderSequence &&
        document === this.document &&
        frame === this.frames[pageNumber - 1] &&
        this.wantedPages.has(pageNumber)
      ) {
        frame.style.width = canvas.style.width;
        frame.style.height = canvas.style.height;
        const separator = this.pageSeparators[pageNumber - 1];
        if (separator) {
          separator.style.width = frame.style.width;
        }
        frame.replaceChildren(canvas);
        this.renderedPages.add(pageNumber);
        this.scheduleViewportUpdate();
      }
    } catch (error) {
      if (sequence === this.renderSequence && !this.isRenderCancellation(error)) {
        this.onRenderError(error);
      }
    } finally {
      if (this.renderingPages.get(pageNumber) === sequence) {
        this.renderingPages.delete(pageNumber);
      }
    }
  }

  private findPageAtOffset(offset: number): number {
    let low = 0;
    let high = this.frames.length - 1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const top = this.frameTop(middle);
      const bottom = top + this.frames[middle].offsetHeight;
      if (offset < top) {
        high = middle - 1;
      } else if (offset > bottom) {
        low = middle + 1;
      } else {
        return middle + 1;
      }
    }

    const before = Math.max(0, high);
    const after = Math.min(this.frames.length - 1, low);
    const beforeDistance = Math.abs(
      offset - this.frameTop(before) - this.frames[before].offsetHeight / 2,
    );
    const afterDistance = Math.abs(
      offset - this.frameTop(after) - this.frames[after].offsetHeight / 2,
    );
    return (beforeDistance <= afterDistance ? before : after) + 1;
  }

  private findFirstFrameEndingAfter(offset: number): number {
    let low = 0;
    let high = this.frames.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (
        this.frameTop(middle) + this.frames[middle].offsetHeight <=
        offset
      ) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return low;
  }

  private findFirstFrameStartingAfter(offset: number): number {
    let low = 0;
    let high = this.frames.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.frameTop(middle) <= offset) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return low;
  }

  private frameTop(index: number): number {
    return this.pageList.offsetTop + this.frames[index].offsetTop;
  }

  private setPlaceholderSize(frame: HTMLElement): void {
    frame.style.width = `${Math.ceil(612 * this.renderScale)}px`;
    frame.style.height = `${Math.ceil(792 * this.renderScale)}px`;
  }

  private applyPageLayout(): void {
    this.pageList.classList.toggle("page-list--single", this.pageLayout === "single");
    this.pageList.classList.toggle("page-list--two-page", this.pageLayout === "two-page");
    if (this.pageLayout === "continuous") {
      for (const frame of this.frames) {
        frame.hidden = false;
      }
      return;
    }

    const visiblePages = this.visiblePageNumbers();
    for (let index = 0; index < this.frames.length; index += 1) {
      const pageNumber = index + 1;
      this.frames[index].hidden = !visiblePages.has(pageNumber);
    }
  }

  private clearPageWheelNavigation(): void {
    window.clearTimeout(this.pageWheelTimer);
    this.pageWheelTimer = 0;
    this.pageWheelDelta = 0;
  }

  private visiblePageNumbers(): Set<number> {
    if (this.pageLayout === "single") {
      return new Set([this.currentPage]);
    }

    const firstPage = Math.floor((this.currentPage - 1) / 2) * 2 + 1;
    const pages = new Set([firstPage]);
    if (firstPage + 1 <= this.frames.length) {
      pages.add(firstPage + 1);
    }
    return pages;
  }

  private isRenderCancellation(error: unknown): boolean {
    return error instanceof Error && error.name === "RenderingCancelledException";
  }

  private clampScale(scale: number): number {
    return Math.max(0.25, Math.min(4, scale));
  }
}

export const PdfPasswordReason = PasswordResponses;
