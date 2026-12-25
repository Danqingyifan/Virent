export interface PickedBackupFile {
  name: string;
  content: string;
  byteSize: number;
}

const MAX_BACKUP_FILE_BYTES = 50 * 1024 * 1024; // 50 MB safety cap

/**
 * Cross-platform file picker for encrypted `.cszbackup.json` backups.
 * - Web: creates a temporary `<input type="file">` element.
 * - Native (Android / iOS): uses `expo-document-picker` + SDK 58 `File.prototype.text()`.
 */
export async function pickBackupTextFile(): Promise<PickedBackupFile | null> {
  const isWebBrowser =
    typeof window !== 'undefined' && typeof document !== 'undefined';

  if (isWebBrowser) {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,.cszbackup.json,application/json,text/plain';
      let settled = false;
      const done = (val: PickedBackupFile | null) => {
        if (settled) return;
        settled = true;
        input.remove();
        resolve(val);
      };
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        input.remove();
        reject(err);
      };

      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) {
          done(null);
          return;
        }
        if (file.size > MAX_BACKUP_FILE_BYTES) {
          fail(new Error('备份文件过大（超过 50MB），请确认选择的是正确的加密备份文件'));
          return;
        }
        try {
          const content = await file.text();
          done({ name: file.name, content, byteSize: file.size });
        } catch {
          done(null);
        }
      };

      input.oncancel = () => done(null);
      input.style.display = 'none';
      document.body.appendChild(input);
      input.click();
    });
  }

  const [DocumentPicker, FileSystem] = await Promise.all([
    import('expo-document-picker'),
    import('expo-file-system'),
  ]);

  const result = await DocumentPicker.getDocumentAsync({
    type: ['application/json', 'text/plain', '*/*'],
    copyToCacheDirectory: true,
    multiple: false,
  });

  if (result.canceled || !result.assets?.[0]) {
    return null;
  }

  const picked = result.assets[0];
  const file = new FileSystem.File(picked.uri);
  try {
    const reportedSize =
      typeof picked.size === 'number' && picked.size > 0
        ? picked.size
        : file.size;
    if (typeof reportedSize === 'number' && reportedSize > MAX_BACKUP_FILE_BYTES) {
      throw new Error('备份文件过大（超过 50MB），请确认选择的是正确的加密备份文件');
    }
    const content = await file.text();
    return {
      name: picked.name || 'backup.cszbackup.json',
      content,
      byteSize:
        typeof reportedSize === 'number' && reportedSize > 0
          ? reportedSize
          : content.length,
    };
  } finally {
    try {
      if (file.exists) file.delete();
    } catch {
      // Ignore cache cleanup failures
    }
  }
}
