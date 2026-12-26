import { invoke } from '../invoke';
import type { ContextAction } from '../ui/contextActions';

type ImageKind = 'disc' | 'attachment';
type ImageSource = { assetId: string } | { dataUrl: string };

export function exportImage(kind: ImageKind, title: string, source: ImageSource) {
  return invoke<boolean>('library_export_image', { kind, title, source });
}

// Keep stored images in the native process. Only unsaved drafts need their bytes sent back.
export function downloadActions(kind: ImageKind, title: string, image?: {
  assetId?: string | null; dataUrl?: string;
} | null): ContextAction[] {
  const source = image?.dataUrl ? { dataUrl: image.dataUrl } : image?.assetId ? { assetId: image.assetId } : null;
  if (!source) return [];
  const name = kind === 'disc' ? '碟面' : '附件图';
  return [{
    label: '下载' + name,
    run: async () => {
      if (await exportImage(kind, title, source)) return name + '已保存';
    },
  }];
}
