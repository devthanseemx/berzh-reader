export interface PdfSource {
  readonly name: string;
  readonly identity?: string;
  read(): Promise<Uint8Array>;
}
