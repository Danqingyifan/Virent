export interface PickedBackupFile {
  name: string;
  content: string;
  byteSize: number;
}

/**
 * Cross-platform file picker for encrypted `.cszbackup.json` backups.
 * - Web: creates a temporary `<input type="file">` element.
 * - Native (Android / iOS): uses `expo-document-picker` + SDK 58 `File.prototype.text()`.
 */
export async function pickBackupTextFile(): Promise<PickedBackupFile | null> {
  const isReactNative =
    typeof navigator !== 'undefined' && navigator.product === 'ReactNative';

  if (!isReactNative && typeof document !== 'undefined') {
    return new Promise((resolve) => {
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

      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) {
          done(null);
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
  const content = await file.text();
  return {
    name: picked.name || 'backup.cszbackup.json',
    content,
    byteSize:
      typeof picked.size === 'number' && picked.size > 0
        ? picked.size
        : content.length,
  };
}
