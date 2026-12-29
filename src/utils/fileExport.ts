import { Platform, Share } from 'react-native';
import { Asset } from 'expo-asset';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { utf8ToBytes } from '@/infra/crypto/sha256';

export interface FileExportResult {
  delivered: 'DOWNLOAD' | 'FILE_SHARE' | 'SHARE' | 'PREVIEW_ONLY';
  fileUri?: string;
}

export interface SavedBackupFileInfo {
  filename: string;
  byteSize: number;
  fileUri?: string;
  displayPath: string;
  storageKind: 'APP_DOCUMENTS' | 'WEB_DOWNLOAD' | 'MEMORY_ONLY';
}

function sanitizeFilename(filename: string): string {
  return filename.replace(/[/\\:*?"<>|]/g, '_');
}

function getUtiForFilename(filename: string): string {
  if (filename.endsWith('.xlsx')) return 'org.openxmlformats.spreadsheetml.sheet';
  if (filename.endsWith('.csv')) return 'public.comma-separated-values-text';
  if (filename.endsWith('.json')) return 'public.json';
  if (filename.endsWith('.jpg') || filename.endsWith('.jpeg')) return 'public.jpeg';
  if (filename.endsWith('.png')) return 'public.png';
  return 'public.plain-text';
}

function isPickerCancelError(error: unknown): boolean {
  const msg =
    error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return /cancel/i.test(msg);
}

/**
 * Formats a `file://` or Android SAF `content://` URI into a readable path string.
 */
function formatReadableUriPath(uri: string): string {
  let decoded = uri;
  try {
    decoded = decodeURIComponent(uri);
  } catch {
    decoded = uri;
  }

  if (decoded.startsWith('content://')) {
    const docIdx = decoded.lastIndexOf('/document/');
    if (docIdx >= 0) {
      const docPart = decoded.slice(docIdx + '/document/'.length);
      const primaryIdx = docPart.indexOf('primary:');
      if (primaryIdx >= 0) {
        return docPart.slice(primaryIdx + 'primary:'.length);
      }
      return docPart;
    }
    const primaryIdx = decoded.indexOf('primary:');
    if (primaryIdx >= 0) {
      return decoded.slice(primaryIdx + 'primary:'.length);
    }
    return decoded;
  }

  return decoded.replace(/^file:\/\//, '');
}

/**
 * Saves an encrypted backup file persistently in app Documents/backups on native
 * or triggers a browser download on web.
 */
export async function saveBackupFileLocally(
  filename: string,
  content: string,
  mimeType: string,
): Promise<SavedBackupFileInfo> {
  const safeName = sanitizeFilename(filename);
  const byteSize = utf8ToBytes(content).length;

  if (Platform.OS === 'web') {
    try {
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = safeName;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return {
        filename: safeName,
        byteSize,
        displayPath: safeName,
        storageKind: 'WEB_DOWNLOAD',
      };
    } catch {
      return {
        filename: safeName,
        byteSize,
        displayPath: '',
        storageKind: 'MEMORY_ONLY',
      };
    }
  }

  try {
    const backupsDir = new Directory(Paths.document, 'backups');
    backupsDir.create({ intermediates: true, idempotent: true });
    const file = new File(backupsDir, safeName);
    file.create({ overwrite: true });
    await file.write(content);
    return {
      filename: safeName,
      byteSize,
      fileUri: file.uri,
      displayPath: formatReadableUriPath(file.uri),
      storageKind: 'APP_DOCUMENTS',
    };
  } catch {
    return {
      filename: safeName,
      byteSize,
      displayPath: '',
      storageKind: 'MEMORY_ONLY',
    };
  }
}

/**
 * Opens the native share sheet for an already-written local file, falling back
 * to plain-text Share if `expo-sharing` is unavailable.
 */
export async function shareLocalFile(
  fileUri: string,
  filename: string,
  mimeType: string,
  fallbackContent?: string,
): Promise<'FILE_SHARE' | 'SHARE' | 'UNAVAILABLE'> {
  const safeName = sanitizeFilename(filename);
  try {
    const canShare = await Sharing.isAvailableAsync();
    if (canShare) {
      const cleanMime = mimeType.split(';')[0].trim() || 'text/plain';
      await Sharing.shareAsync(fileUri, {
        mimeType: cleanMime,
        dialogTitle: safeName,
        UTI: getUtiForFilename(safeName),
      });
      return 'FILE_SHARE';
    }
  } catch {
    // Fallback to plain-text Share if native file sharing fails
  }

  if (fallbackContent !== undefined) {
    try {
      await Share.share({
        title: safeName,
        message: fallbackContent,
      });
      return 'SHARE';
    } catch {
      return 'UNAVAILABLE';
    }
  }

  return 'UNAVAILABLE';
}

/**
 * Prompts the user to pick a public phone folder (e.g. Download) and saves the
 * backup file there. Returns null if the user cancels the folder picker.
 */
export async function saveFileToPickedFolder(
  filename: string,
  content: string,
  mimeType: string,
): Promise<{ fileUri: string; displayPath: string } | null> {
  if (Platform.OS === 'web') return null;

  let dir: Directory;
  try {
    dir = await Directory.pickDirectoryAsync();
  } catch (err) {
    if (isPickerCancelError(err)) {
      return null;
    }
    throw err;
  }

  const safeName = sanitizeFilename(filename);
  const cleanMime = mimeType.split(';')[0].trim() || 'application/json';
  const outFile = dir.createFile(safeName, cleanMime);
  await outFile.write(content);
  return {
    fileUri: outFile.uri,
    displayPath: formatReadableUriPath(outFile.uri),
  };
}

/**
 * Cross-platform real file delivery:
 * - Web: triggers native browser Blob `<a download>` file download.
 * - Android / iOS: writes a real file to app cache via `expo-file-system` and
 *   opens the native file share/save sheet via `expo-sharing` (so users can save
 *   a real `.csv` / `.json` file or open it directly in Excel / WPS / WeChat).
 */
export async function saveAndShareTextFile(
  filename: string,
  content: string,
  mimeType: string,
): Promise<FileExportResult> {
  if (Platform.OS === 'web') {
    try {
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { delivered: 'DOWNLOAD' };
    } catch {
      return { delivered: 'PREVIEW_ONLY' };
    }
  }

  // Native Android / iOS: write a real file and share as file attachment
  try {
    const safeName = sanitizeFilename(filename);
    const file = new File(Paths.cache, safeName);
    file.create({ overwrite: true });
    await file.write(content);

    const canShare = await Sharing.isAvailableAsync();
    if (canShare) {
      const cleanMime = mimeType.split(';')[0].trim() || 'text/plain';
      await Sharing.shareAsync(file.uri, {
        mimeType: cleanMime,
        dialogTitle: safeName,
        UTI: getUtiForFilename(safeName),
      });
      return { delivered: 'FILE_SHARE', fileUri: file.uri };
    }
  } catch {
    // Fallback to plain-text Share if native file sharing is unavailable
  }

  try {
    await Share.share({
      title: filename,
      message: content,
    });
    return { delivered: 'SHARE' };
  } catch {
    return { delivered: 'PREVIEW_ONLY' };
  }
}

/**
 * Cross-platform binary file delivery (e.g. `.xlsx` Excel workbooks):
 * - Web: triggers native browser Blob `<a download>` file download.
 * - Android / iOS: writes binary bytes to app cache via `expo-file-system` and
 *   opens the native share/open-in sheet via `expo-sharing`.
 */
export async function saveAndShareBinaryFile(
  filename: string,
  bytes: Uint8Array,
  mimeType: string,
): Promise<FileExportResult> {
  const safeName = sanitizeFilename(filename);
  const cleanMime = mimeType.split(';')[0].trim() || 'application/octet-stream';

  if (Platform.OS === 'web') {
    try {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy], { type: cleanMime });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = safeName;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { delivered: 'DOWNLOAD' };
    } catch {
      return { delivered: 'PREVIEW_ONLY' };
    }
  }

  const file = new File(Paths.cache, safeName);
  file.create({ overwrite: true });
  await file.write(bytes);

  const canShare = await Sharing.isAvailableAsync();
  if (canShare) {
    await Sharing.shareAsync(file.uri, {
      mimeType: cleanMime,
      dialogTitle: safeName,
      UTI: getUtiForFilename(safeName),
    });
    return { delivered: 'FILE_SHARE', fileUri: file.uri };
  }

  return { delivered: 'PREVIEW_ONLY', fileUri: file.uri };
}

/**
 * Shares or saves a bundled static image asset (e.g. QR code) via the native
 * OS share sheet so users can save it to their gallery or open it in WeChat/Alipay.
 */
export async function shareBundledImageAsset(
  assetModule: number,
  filename: string,
  mimeType = 'image/jpeg',
): Promise<'FILE_SHARE' | 'DOWNLOAD' | 'UNAVAILABLE'> {
  const safeName = sanitizeFilename(filename);
  const asset = Asset.fromModule(assetModule);
  await asset.downloadAsync();
  const sourceUri = asset.localUri ?? asset.uri;
  if (!sourceUri) return 'UNAVAILABLE';

  if (Platform.OS === 'web') {
    try {
      const anchor = document.createElement('a');
      anchor.href = sourceUri;
      anchor.download = safeName;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      return 'DOWNLOAD';
    } catch {
      return 'UNAVAILABLE';
    }
  }

  let shareUri = sourceUri;
  try {
    const srcFile = new File(sourceUri);
    const bytes = await srcFile.bytes();
    const outFile = new File(Paths.cache, safeName);
    outFile.create({ overwrite: true });
    await outFile.write(bytes);
    shareUri = outFile.uri;
  } catch {
    // Fall back to sharing sourceUri directly if cache copy fails
  }

  try {
    const canShare = await Sharing.isAvailableAsync();
    if (!canShare) return 'UNAVAILABLE';
    await Sharing.shareAsync(shareUri, {
      mimeType,
      dialogTitle: safeName,
      UTI: getUtiForFilename(safeName),
    });
    return 'FILE_SHARE';
  } catch {
    return 'UNAVAILABLE';
  }
}
