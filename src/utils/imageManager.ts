import { generateId } from './math';

export const MAX_IMAGE_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB limit
export const MAX_IMAGE_DIMENSION = 1600; // Cap longest side for memory/GPU efficiency
const MAX_DECODED_CACHE = 48;

const DB_NAME = 'worb_image_assets_db';
const DB_VERSION = 1;
const STORE_NAME = 'assets';

interface CachedBitmapEntry {
  image: ImageBitmap | HTMLImageElement;
  lastUsed: number;
}

const memoryBlobStore = new Map<string, Blob>();
const decodedCache = new Map<string, CachedBitmapEntry>();
const pendingLoads = new Set<string>();
const assetListeners = new Set<(assetId: string) => void>();

let dbPromise: Promise<IDBDatabase | null> | null = null;
let supportsWebPEncoding: boolean | null = null;

function canEncodeWebP(): boolean {
  if (supportsWebPEncoding !== null) return supportsWebPEncoding;
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    supportsWebPEncoding = c.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    supportsWebPEncoding = false;
  }
  return supportsWebPEncoding;
}

function getDB(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === 'undefined') {
    dbPromise = Promise.resolve(null);
    return dbPromise;
  }
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function saveBlobToDB(assetId: string, blob: Blob): Promise<void> {
  memoryBlobStore.set(assetId, blob);
  const db = await getDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(blob, assetId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function loadBlobFromDB(assetId: string): Promise<Blob | null> {
  const mem = memoryBlobStore.get(assetId);
  if (mem) return mem;

  const db = await getDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(assetId);
      req.onsuccess = () => {
        const res = req.result;
        if (res instanceof Blob) {
          memoryBlobStore.set(assetId, res);
          resolve(res);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function disposeDecodedImage(image: ImageBitmap | HTMLImageElement) {
  if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) {
    try {
      image.close();
    } catch {
      // Ignore already-closed bitmap
    }
  }
}

function setDecodedCache(assetId: string, image: ImageBitmap | HTMLImageElement) {
  const existing = decodedCache.get(assetId);
  if (existing && existing.image !== image) {
    disposeDecodedImage(existing.image);
  }
  decodedCache.set(assetId, { image, lastUsed: performance.now() });

  // Evict least-recently-used entries if cache exceeds limit
  if (decodedCache.size > MAX_DECODED_CACHE) {
    let oldestKey: string | null = null;
    let oldestTime = Infinity;
    for (const [key, entry] of decodedCache.entries()) {
      if (key !== assetId && entry.lastUsed < oldestTime) {
        oldestTime = entry.lastUsed;
        oldestKey = key;
      }
    }
    if (oldestKey) {
      const evicted = decodedCache.get(oldestKey);
      if (evicted) disposeDecodedImage(evicted.image);
      decodedCache.delete(oldestKey);
    }
  }
}

function notifyAssetLoaded(assetId: string) {
  assetListeners.forEach((listener) => listener(assetId));
}

export function subscribeAssetLoaded(listener: (assetId: string) => void): () => void {
  assetListeners.add(listener);
  return () => {
    assetListeners.delete(listener);
  };
}

async function decodeBlobToDrawable(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob);
    } catch {
      // Fall back to HTMLImageElement if createImageBitmap fails (e.g. certain SVG blobs)
    }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Unable to decode image'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

export interface ProcessedImageAsset {
  assetId: string;
  naturalWidth: number;
  naturalHeight: number;
}

export async function processAndStoreImageFile(file: File): Promise<ProcessedImageAsset> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (PNG, JPG, WebP, GIF, or SVG).');
  }

  if (file.size > MAX_IMAGE_FILE_SIZE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(`Image is too large (${sizeMb} MB). Maximum allowed size is 5 MB.`);
  }

  const decoded = await decodeBlobToDrawable(file);
  const srcWidth = 'naturalWidth' in decoded ? decoded.naturalWidth : decoded.width;
  const srcHeight = 'naturalHeight' in decoded ? decoded.naturalHeight : decoded.height;

  if (!srcWidth || !srcHeight) {
    disposeDecodedImage(decoded);
    throw new Error('Could not read image dimensions.');
  }

  const longestSide = Math.max(srcWidth, srcHeight);
  const downscaleRatio = longestSide > MAX_IMAGE_DIMENSION ? MAX_IMAGE_DIMENSION / longestSide : 1;
  const targetWidth = Math.max(1, Math.round(srcWidth * downscaleRatio));
  const targetHeight = Math.max(1, Math.round(srcHeight * downscaleRatio));

  let finalBlob: Blob = file;
  let finalDrawable: ImageBitmap | HTMLImageElement = decoded;

  // Downscale oversized images or normalize large rasters to compressed WebP for fast memory & storage
  const shouldReencode =
    downscaleRatio < 1 || (file.size > 350 * 1024 && file.type !== 'image/svg+xml');

  if (shouldReencode) {
    const offscreen = document.createElement('canvas');
    offscreen.width = targetWidth;
    offscreen.height = targetHeight;
    const ctx = offscreen.getContext('2d');

    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(decoded, 0, 0, targetWidth, targetHeight);

      const mime = canEncodeWebP() ? 'image/webp' : 'image/png';
      const compressed = await canvasToBlob(offscreen, mime, 0.86);

      // Reclaim temporary canvas backing store immediately
      offscreen.width = 0;
      offscreen.height = 0;

      if (compressed && (downscaleRatio < 1 || compressed.size < file.size)) {
        finalBlob = compressed;
        disposeDecodedImage(decoded);
        finalDrawable = await decodeBlobToDrawable(compressed);
      }
    }
  }

  const assetId = `img_${generateId()}`;
  await saveBlobToDB(assetId, finalBlob);
  setDecodedCache(assetId, finalDrawable);

  return {
    assetId,
    naturalWidth: targetWidth,
    naturalHeight: targetHeight,
  };
}

export function getDecodedImage(assetId: string): ImageBitmap | HTMLImageElement | null {
  const cached = decodedCache.get(assetId);
  if (cached) {
    cached.lastUsed = performance.now();
    return cached.image;
  }

  if (!pendingLoads.has(assetId)) {
    pendingLoads.add(assetId);
    loadBlobFromDB(assetId)
      .then(async (blob) => {
        if (!blob) return;
        const drawable = await decodeBlobToDrawable(blob);
        setDecodedCache(assetId, drawable);
        notifyAssetLoaded(assetId);
      })
      .catch(() => {
        // Ignore decode failures on missing assets
      })
      .finally(() => {
        pendingLoads.delete(assetId);
      });
  }

  return null;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image blob'));
    reader.readAsDataURL(blob);
  });
}

export async function exportAssetsAsDataUrls(
  assetIds: string[]
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const unique = Array.from(new Set(assetIds));
  for (const id of unique) {
    const blob = await loadBlobFromDB(id);
    if (blob) {
      result[id] = await blobToDataUrl(blob);
    }
  }
  return result;
}

export async function importAssetsFromDataUrls(
  assets: Record<string, string>
): Promise<void> {
  const entries = Object.entries(assets);
  for (const [assetId, dataUrl] of entries) {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) continue;
    try {
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      await saveBlobToDB(assetId, blob);
      const drawable = await decodeBlobToDrawable(blob);
      setDecodedCache(assetId, drawable);
      notifyAssetLoaded(assetId);
    } catch {
      // Skip malformed imported asset
    }
  }
}

export async function pruneUnusedAssets(activeAssetIds: Set<string>): Promise<void> {
  for (const [key, entry] of decodedCache.entries()) {
    if (!activeAssetIds.has(key)) {
      disposeDecodedImage(entry.image);
      decodedCache.delete(key);
    }
  }
  for (const key of memoryBlobStore.keys()) {
    if (!activeAssetIds.has(key)) {
      memoryBlobStore.delete(key);
    }
  }

  const db = await getDB();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAllKeys();
    req.onsuccess = () => {
      const keys = req.result;
      for (const k of keys) {
        if (typeof k === 'string' && !activeAssetIds.has(k)) {
          store.delete(k);
        }
      }
    };
  } catch {
    // Ignore DB cleanup errors
  }
}
