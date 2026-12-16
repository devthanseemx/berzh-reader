export interface PdfSource {
  readonly name: string;
  read(): Promise<Uint8Array>;
}
