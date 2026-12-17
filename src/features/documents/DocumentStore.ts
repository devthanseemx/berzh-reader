import type { PdfSource } from "../../shared/PdfSource";

export interface ReaderDocument {
  id: string;
  name: string;
  source: PdfSource;
  page: number;
  scale: number | null;
  pageCount: number;
}

export interface AddFilesResult {
  added: number;
  reused: number;
  rejected: number;
}

export class DocumentStore {
  private readonly items: ReaderDocument[] = [];
  private selectedId: string | null = null;

  get documents(): readonly ReaderDocument[] {
    return this.items;
  }

  get active(): ReaderDocument | undefined {
    return this.items.find((document) => document.id === this.selectedId);
  }

  get activeId(): string | null {
    return this.selectedId;
  }

  addFiles(files: readonly File[]): AddFilesResult {
    return this.addSources(
      files.map((file): PdfSource => ({
        name: file.name,
        identity: `file:${file.name.toLowerCase()}:${file.size}:${file.lastModified}`,
        read: async () => new Uint8Array(await file.arrayBuffer()),
      })),
    );
  }

  addSources(sources: readonly PdfSource[]): AddFilesResult {
    let added = 0;
    let reused = 0;
    let rejected = 0;

    for (const source of sources) {
      if (!source.name.toLowerCase().endsWith(".pdf")) {
        rejected += 1;
        continue;
      }

      const existing = source.identity
        ? this.items.find((document) => document.source.identity === source.identity)
        : undefined;
      if (existing) {
        this.selectedId = existing.id;
        reused += 1;
        continue;
      }

      const document: ReaderDocument = {
        id: crypto.randomUUID(),
        name: source.name,
        source,
        page: 1,
        scale: null,
        pageCount: 0,
      };

      this.items.push(document);
      this.selectedId = document.id;
      added += 1;
    }

    return { added, reused, rejected };
  }

  select(id: string): boolean {
    if (!this.items.some((document) => document.id === id)) {
      return false;
    }

    this.selectedId = id;
    return true;
  }

  close(id: string): ReaderDocument | undefined {
    const index = this.items.findIndex((document) => document.id === id);
    if (index < 0) {
      return undefined;
    }

    const [closed] = this.items.splice(index, 1);
    if (this.selectedId === id) {
      this.selectedId = this.items[Math.min(index, this.items.length - 1)]?.id ?? null;
    }

    return closed;
  }

  update(id: string, update: Partial<Pick<ReaderDocument, "page" | "scale" | "pageCount">>): void {
    const document = this.items.find((item) => item.id === id);
    if (document) {
      Object.assign(document, update);
    }
  }
}
