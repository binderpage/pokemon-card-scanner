/** 单张自定义图片免压缩阈值（< 1 MB 的原图直接保留，不做压缩或格式转换）。 */
export const UPLOAD_IMAGE_SKIP_COMPRESS_BYTES = 1024 * 1024;
/** 单张自定义图片超限时的压缩目标上限（< 1 MB，预留余量至 950 KB）。 */
export const UPLOAD_IMAGE_TARGET_MAX_BYTES = 950 * 1024;
/** 选取本地原图时的客户端安全上限（20 MB；上传前会自动压缩到 < 1 MB）。 */
export const CUSTOM_IMAGE_MAX_BYTES = 20 * 1024 * 1024;

export const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export function validateImageFile(file: File): string | null {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    return 'Only PNG, JPEG, or WebP images are supported.';
  }
  if (file.size > CUSTOM_IMAGE_MAX_BYTES) {
    return 'Image must be 20 MB or smaller.';
  }
  return null;
}

function loadHtmlImage(
  src: string,
  crossOrigin = false
): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = src;
  });
}

function encodeCanvasBlob(
  canvas: HTMLCanvasElement,
  mime: string,
  quality?: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to read compressed image'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Read failed'));
    reader.readAsDataURL(blob);
  });
}

/** 将 canvas 迭代压缩为体积严格小于 maxBytes（默认 < 1 MB）的 WebP/JPEG Blob。 */
export async function canvasToCompressedBlob(
  source: HTMLCanvasElement,
  maxBytes = UPLOAD_IMAGE_TARGET_MAX_BYTES,
  initialQuality = 0.9
): Promise<Blob> {
  const qualitySteps = [initialQuality, 0.82, 0.74, 0.66, 0.58, 0.5, 0.42];
  let current = source;
  const tempCanvases: HTMLCanvasElement[] = [];
  let webpSupported = true;

  try {
    let bestBlob: Blob | null = null;
    for (let scalePass = 0; scalePass < 4; scalePass++) {
      for (const q of qualitySteps) {
        let blob: Blob | null = null;
        if (webpSupported) {
          const webp = await encodeCanvasBlob(current, 'image/webp', q);
          if (webp && webp.type === 'image/webp') {
            blob = webp;
          } else {
            webpSupported = false;
          }
        }
        if (!blob) {
          blob = await encodeCanvasBlob(current, 'image/jpeg', q);
        }
        if (!blob) continue;
        if (!bestBlob || blob.size < bestBlob.size) {
          bestBlob = blob;
        }
        if (blob.size <= maxBytes) {
          return blob;
        }
      }
      // 质量降到下限仍超限时，按 0.8 比例缩小分辨率再试
      const nextW = Math.max(1, Math.round(current.width * 0.8));
      const nextH = Math.max(1, Math.round(current.height * 0.8));
      if (nextW === current.width && nextH === current.height) break;
      const resized = document.createElement('canvas');
      resized.width = nextW;
      resized.height = nextH;
      const ctx = resized.getContext('2d');
      if (!ctx) break;
      ctx.drawImage(current, 0, 0, nextW, nextH);
      tempCanvases.push(resized);
      current = resized;
    }
    if (bestBlob) return bestBlob;
    const fallback = await encodeCanvasBlob(source, 'image/png');
    if (!fallback) throw new Error('Could not encode image');
    return fallback;
  } finally {
    for (const c of tempCanvases) {
      c.width = 0;
      c.height = 0;
    }
  }
}

/** 将用户选中的本地图片转为 Data URL：本身 < 1 MB 时直接保留原图，>= 1 MB 时压缩为最大边 1800px、< 1 MB 的 WebP。 */
export async function compressOriginalToDataUrl(file: File): Promise<string> {
  if (file.size < UPLOAD_IMAGE_SKIP_COMPRESS_BYTES) {
    return blobToDataUrl(file);
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(objectUrl, false);
    const maxEdge = 1800;
    const scale = Math.min(
      1,
      maxEdge / Math.max(img.naturalWidth, img.naturalHeight, 1)
    );
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.drawImage(img, 0, 0, width, height);
    const blob = await canvasToCompressedBlob(
      canvas,
      UPLOAD_IMAGE_TARGET_MAX_BYTES,
      0.88
    );
    canvas.width = 0;
    canvas.height = 0;
    return blobToDataUrl(blob);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** 将 Data URL 转为上传用的 File 对象。 */
export async function dataUrlToFile(
  dataUrl: string,
  filenameBase: string
): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  const type = blob.type || 'image/webp';
  const ext =
    type === 'image/png' ? 'png' : type === 'image/jpeg' ? 'jpg' : 'webp';
  return new File([blob], `${filenameBase}.${ext}`, { type });
}
