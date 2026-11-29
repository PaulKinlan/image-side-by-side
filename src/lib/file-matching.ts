const IMAGE_EXTENSION_TO_MIME = new Map<string, string>([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.jfif', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.avif', 'image/avif'],
  ['.bmp', 'image/bmp'],
  ['.svg', 'image/svg+xml'],
  ['.ico', 'image/x-icon'],
  ['.tif', 'image/tiff'],
  ['.tiff', 'image/tiff'],
  ['.heic', 'image/heic'],
  ['.heif', 'image/heif'],
]);

/** Infer a MIME type from a filename extension when the browser omits `File.type`. */
export function inferMimeFromFilename(filename: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot === -1) return '';
  return IMAGE_EXTENSION_TO_MIME.get(filename.slice(dot).toLowerCase()) || '';
}

/** Check whether a MIME type and filename match a comma-separated `accept` attribute value. */
export function matchesAccept(mimeType: string, filename: string, acceptVal: string): boolean {
  const trimmed = acceptVal.trim();
  if (!trimmed) return true;

  const effectiveMime = (mimeType || inferMimeFromFilename(filename)).toLowerCase().trim();
  const [typeMain = '', typeSub = ''] = effectiveMime.split('/').map((part) => part.trim());
  const lowerName = filename.toLowerCase();

  for (const rawAccept of trimmed.split(',')) {
    const token = rawAccept.trim().toLowerCase();
    if (!token) continue;
    if (token.startsWith('.')) {
      if (lowerName.endsWith(token)) return true;
      continue;
    }
    const parts = token.split('/').map((part) => part.trim());
    if (parts.length !== 2) continue;
    const [acceptMain, acceptSub] = parts;
    if (acceptMain === '*' || (typeMain === acceptMain && (acceptSub === '*' || typeSub === acceptSub))) {
      return true;
    }
  }
  return false;
}

/** Find the first `DataTransferItem` matching `acceptVal`, checking extension fallback if type is empty. */
export function firstMatchingItem(
  list: DataTransferItemList | ArrayLike<DataTransferItem> | null | undefined,
  acceptVal: string,
): DataTransferItem | undefined {
  if (!list) return undefined;
  return Array.from(list).find((item) => {
    if (item.kind !== 'file') return false;
    if (item.type) {
      return matchesAccept(item.type, '', acceptVal);
    }
    const file = typeof item.getAsFile === 'function' ? item.getAsFile() : null;
    if (!file) return false;
    return matchesAccept(file.type, file.name, acceptVal);
  });
}

/** Extract the first matching file from a drag/clipboard `DataTransfer` (including `files` fallback). */
export function getMatchingFileData(
  data: DataTransfer | null | undefined,
  acceptVal: string,
): { file?: File; rejectedFile?: File } {
  if (!data) return {};

  if (data.items && data.items.length > 0) {
    const matchingItem = firstMatchingItem(data.items, acceptVal);
    if (matchingItem) {
      const file = matchingItem.getAsFile() || undefined;
      if (file) return { file };
    }
    for (const item of Array.from(data.items)) {
      if (item.kind === 'file') {
        const candidate = item.getAsFile() || undefined;
        if (candidate && matchesAccept(candidate.type, candidate.name, acceptVal)) {
          return { file: candidate };
        }
        if (candidate) {
          return { rejectedFile: candidate };
        }
      }
    }
  }

  if (data.files && data.files.length > 0) {
    const files = Array.from(data.files);
    const matched = files.find((file) => matchesAccept(file.type, file.name, acceptVal));
    if (matched) return { file: matched };
    return { rejectedFile: files[0] };
  }

  return {};
}
