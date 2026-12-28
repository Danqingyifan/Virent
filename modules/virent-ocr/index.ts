export interface LocalOcrLine {
  text: string;
  /** Normalized [0..1] left X coordinate */
  x: number;
  /** Normalized [0..1] top Y coordinate */
  y: number;
  /** Normalized [0..1] width */
  w: number;
  /** Normalized [0..1] height */
  h: number;
}

export interface LocalOcrResult {
  width: number;
  height: number;
  lines: LocalOcrLine[];
}

interface VirentOcrNativeModule {
  isSupported(): boolean;
  recognizeImage(uri: string): Promise<string>;
}

function getOptionalNativeModule(): VirentOcrNativeModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const core = require('expo-modules-core') as {
      requireOptionalNativeModule?: <T>(name: string) => T | null;
    };
    return (
      core.requireOptionalNativeModule?.<VirentOcrNativeModule>('VirentOcr') ??
      null
    );
  } catch {
    return null;
  }
}

export function isLocalOcrSupported(): boolean {
  const mod = getOptionalNativeModule();
  if (!mod || typeof mod.isSupported !== 'function') {
    return false;
  }
  try {
    return Boolean(mod.isSupported());
  } catch {
    return false;
  }
}

export async function recognizeLocalOcr(
  imageUri: string,
): Promise<LocalOcrResult> {
  const mod = getOptionalNativeModule();
  if (!mod || typeof mod.recognizeImage !== 'function') {
    throw new Error(
      '当前安装包未内置本机离线 OCR 模块，请安装 v1.4.0 及以上 APK 或切换为 AI 视觉引擎',
    );
  }
  const rawJson = await mod.recognizeImage(imageUri);
  const parsed = JSON.parse(rawJson) as Partial<LocalOcrResult>;
  return {
    width: Number(parsed.width) || 0,
    height: Number(parsed.height) || 0,
    lines: Array.isArray(parsed.lines) ? parsed.lines : [],
  };
}
