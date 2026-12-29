/** v1 IPC contract; mirrored by crates/contracts and crates/domain. */
export interface Descriptor { id: string; label: string }
export interface MediumDraft { carrierId: string; label: string }
export interface EditionDraft {
  categoryId: string; title: string; creator: string; editionLabel: string;
  barcode: string; catalogNumber: string; tags?: string[]; media: MediumDraft[];
}
export interface Sale {
  soldAt: string; amountMinor: number | null; currency: string; platform: string; notes: string;
}
export interface CopyDraft {
  sale?: Sale;
  status: string; acquiredAt: string; amountMinor: number | null; currency: string;
  seller: string; purchaseUrl: string; storageLocation: string; notes: string;
}
export interface DiscEdit {
  outer: { x: number; y: number }[];
  inner: { x: number; y: number }[];
  adjust: { exposure: number; contrast: number; saturation: number; clarity: number };
  trim: number;
  rotation: number;
  auto: boolean;
}
export interface DiscAsset { discIndex: number; assetId: string; sourceAssetId?: string; edit?: DiscEdit }
export interface LibraryCopy {
  id: string; editionId: string; revision: number; addedAt: string;
  editionRevision: number; editionCopyCount: number; coverAssetId: string | null;
  discAssets: DiscAsset[];
  modelAssetId: string | null; modelTitle: string | null;
  edition: EditionDraft; copy: CopyDraft;
  source: EditionSource | null;
}
export interface EditionSource { providerId: string; externalId: string; fetchedAt: string }
export type TagMatchMode = 'any' | 'all';
export interface LibraryQuery { tags?: string[]; tagMatchMode?: TagMatchMode; artist?: string; categoryId: string; status: string | null; query: string }
export interface LibrarySnapshot {
  tagOptions: string[]; artistOptions: string[];
  copies: LibraryCopy[]; categories: Descriptor[]; carriers: Descriptor[];
  amounts: Record<string, string>; ownedCount: number; mediumCount: number; unpricedCount: number;
}
export interface PhysicalDraft {
  discFaces?: (DiscFace | null)[];
  accessories: import('../collection/archive/records').Entry[];
}
export interface CreateCopy {
  physical?: PhysicalDraft;
  requestId: string; edition: EditionDraft | null; existingEditionId: string | null; copy: CopyDraft;
  cover: string | null; model: string | null; modelToken?: string | null;
}
export type CoverChange = { action: 'keep' } | { action: 'remove' } | { action: 'replace'; dataUrl: string };
export type PurchaseEdit = Omit<UpdateCopy, 'requestId'>;
export type EditedDiscFace = { action: 'edited'; dataUrl: string; original: string; edit: DiscEdit };
export type DiscFace = { action: 'keep'; assetId: string; discIndex: number } | { action: 'replace'; dataUrl: string } | EditedDiscFace;
export interface UpdateEdition { discFaces?: (DiscFace | null)[]; purchases?: PurchaseEdit[]; requestId: string; editionId: string; expectedRevision: number; edition: EditionDraft; cover: CoverChange; model: { action: 'keep' } | { action: 'remove' } | { action: 'replace'; text: string } | { action: 'prepared'; token: string } }
export interface UpdateCopy { requestId: string; id: string; expectedRevision: number; copy: CopyDraft }
export interface DeletedCollection {
  categoryLabel: string;
  deletionId: string; title: string; editionLabel: string; acquiredAt: string; storageLocation: string;
  deletedAt: number; expiresAt: number;
}
export interface DeleteCopy { requestId: string; id: string; expectedRevision: number }
export interface LibraryGateway {
  manageTag(original: string | null, replacement: string | null): Promise<string[]>;
  availableTags(): Promise<string[]>;
  move(copyId: string, beforeId: string | null): Promise<void>;
  content(editionId: string): Promise<import('../metadata/gateway').EditionContent | null>;
  saveContent(editionId: string, content: import('../metadata/gateway').EditionContent): Promise<void>;
  backups(): Promise<BackupEntry[]>;
  prepareRestore(path: string): Promise<RestorePreview>;
  restore(token: string): Promise<string>;
  list(query: LibraryQuery): Promise<LibrarySnapshot>;
  create(request: CreateCopy, content?: import('../metadata/gateway').EditionContent): Promise<string>;
  updatePurchases(requestId: string, purchases: PurchaseEdit[]): Promise<string>;
  update(request: UpdateCopy): Promise<string>;
  recentlyDeleted(): Promise<DeletedCollection[]>;
  restoreDeleted(deletionId: string): Promise<void>;
  purgeDeleted(deletionIds: string[]): Promise<void>;
  delete(request: DeleteCopy): Promise<string>;
  updateEdition(request: UpdateEdition, content?: import('../metadata/gateway').EditionContent | null, musicLinks?: import('../integrations/gateway').MusicLinkSelection | null, detachSource?: EditionSource | null): Promise<string>;
  model(assetId: string, preview: boolean): Promise<string>;
  cover(assetId: string): Promise<string>;
  shelfCover(assetId: string): Promise<ArrayBuffer>;
  backup(): Promise<string>;
}
export interface BackupEntry { path: string; name: string; byteLength: number }
export interface RestorePreview { mediaFiles: number; legacyMedia: boolean; token: string; copies: number; editions: number; assets: number; models: number }
export const statuses: Descriptor[] = [
  { id: 'owned', label: '已购入' }, { id: 'wanted', label: '想购入' }, { id: 'transit', label: '在途' }, { id: 'sold', label: '已出' },
];
export const currencies: Descriptor[] = ['CNY', 'HKD', 'JPY'].map(id => ({ id, label: id }));
export const emptyCopy = (): CopyDraft => ({
  status: 'owned', acquiredAt: '', amountMinor: null, currency: 'CNY',
  seller: '', purchaseUrl: '', storageLocation: '', notes: '',
});
