export interface BundledValveCatalog {
  buildId: string;
  itemCount: number;
  size: number;
  sha256: string;
  parts: { assetId: number; size: number }[];
}

export const bundledValveCatalog: BundledValveCatalog | null = null;
