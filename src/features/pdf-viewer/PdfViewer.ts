import {
  GlobalWorkerOptions,
  PasswordResponses,
  getDocument,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type RenderTask,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

export type PasswordPrompt = (reason: number) => Promise<string | null>;

type FitMode = "page" | "width";

export class PdfViewer {
  private document: PDFDocumentProxy | null = null;
  private loadingTask: PDFDocumentLoadingTask | null = null;
  private renderTask: RenderTask | null = null;
  private loadSequence = 0;
  private renderSequence = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly scrollContainer: HTMLElement,
  ) {}

  get hasDocument(): boolean {
    return this.document !== null;
  }

  async open(file: File, requestPassword: PasswordPrompt): Promise<number | null> {
    const sequence = ++this.loadSequence;
    await this.disposeCurrentDocument();
    if (sequence !== this.loadSequence) {
      return null;
    }

    const data = new Uint8Array(await file.arrayBuffer());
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
    return document.numPages;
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
        : Math.min(widthScale, availableHeight / pageSize.height);

    return this.clampScale(scale);
  }

  async renderPage(pageNumber: number, scale: number): Promise<void> {
    const sequence = ++this.renderSequence;
    await this.cancelCurrentRender();

    const document = this.document;
    if (!document || sequence !== this.renderSequence) {
      return;
    }

    const page = await document.getPage(pageNumber);
    if (sequence !== this.renderSequence) {
      return;
    }

    const viewport = page.getViewport({ scale: this.clampScale(scale) });
    const outputScale = Math.min(window.devicePixelRatio || 1, 2);
    const context = this.canvas.getContext("2d", { alpha: false });
    if (!context) {
      throw new Error("Could not create a canvas for PDF rendering.");
    }

    this.canvas.width = Math.ceil(viewport.width * outputScale);
    this.canvas.height = Math.ceil(viewport.height * outputScale);
    this.canvas.style.width = `${Math.ceil(viewport.width)}px`;
    this.canvas.style.height = `${Math.ceil(viewport.height)}px`;

    const task = page.render({
      canvas: this.canvas,
      canvasContext: context,
      viewport,
      transform: outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0],
      background: "#ffffff",
    });
    this.renderTask = task;

    try {
      await task.promise;
    } catch (error) {
      if (sequence !== this.renderSequence || !this.isRenderCancellation(error)) {
        throw error;
      }
    } finally {
      if (this.renderTask === task) {
        this.renderTask = null;
      }
    }
  }

  async clear(): Promise<void> {
    this.loadSequence += 1;
    await this.disposeCurrentDocument();
    this.canvas.width = 0;
    this.canvas.height = 0;
    this.canvas.style.width = "";
    this.canvas.style.height = "";
  }

  private async disposeCurrentDocument(): Promise<void> {
    this.renderSequence += 1;
    await this.cancelCurrentRender();

    const loadingTask = this.loadingTask;
    this.loadingTask = null;
    this.document = null;

    if (loadingTask) {
      await loadingTask.destroy();
    }

    this.canvas.width = 0;
    this.canvas.height = 0;
    this.canvas.style.width = "";
    this.canvas.style.height = "";
  }

  private async cancelCurrentRender(): Promise<void> {
    const task = this.renderTask;
    this.renderTask = null;
    if (!task) {
      return;
    }

    task.cancel();
    try {
      await task.promise;
    } catch (error) {
      if (!this.isRenderCancellation(error)) {
        throw error;
      }
    }
  }

  private isRenderCancellation(error: unknown): boolean {
    return error instanceof Error && error.name === "RenderingCancelledException";
  }

  private clampScale(scale: number): number {
    return Math.max(0.25, Math.min(4, scale));
  }
}

export const PdfPasswordReason = PasswordResponses;
