/**
 * Bina Net — evidence photos.
 *
 * Every photo here is a photo of a thing, not a photo for looking at: a MUAC
 * tape wrapped round an arm, an EPI card in a mother's hand, a scale dial.
 * What matters is that the digits stay readable for the OCR pass and for a
 * Lady Health Supervisor checking the record later.
 *
 * Two hard constraints set the policy:
 *   - The phone is cheap and nearly full. A 12 MP camera JPEG is 3-5 MB; a
 *     day of visits would fill the browser's storage quota and IndexedDB would
 *     start throwing QuotaExceededError in the middle of a visit.
 *   - The worker pays for her own data. These blobs eventually leave the
 *     device, so every kilobyte is her money.
 *
 * So photos are downscaled to a long edge of 1280 px and re-encoded as JPEG
 * before they are stored — typically 150-400 KB, which still resolves the
 * centimetre marks on a MUAC tape and handwriting on a card. Compression is
 * best-effort: if the browser cannot decode or re-encode, the original blob is
 * stored unchanged. Never lose the evidence in order to save space.
 */

import type { StoredPhoto } from "@/lib/types";
import { getStore, newId } from "./index";

/* ------------------------------------------------------------------ */
/* Policy                                                             */
/* ------------------------------------------------------------------ */

/** Long edge, in pixels. Enough for tape marks and card handwriting. */
export const MAX_DIMENSION = 1280;
/** JPEG quality. Above ~0.8 the file doubles for no OCR benefit. */
export const JPEG_QUALITY = 0.72;
/** Below this, compressing is not worth the CPU or the risk. */
export const SKIP_COMPRESSION_BELOW_BYTES = 120 * 1024;

export interface CompressOptions {
  maxDimension?: number;
  quality?: number;
  /** Compress even a small file (e.g. a huge-pixel but well-compressed PNG). */
  force?: boolean;
}

export interface CompressResult {
  blob: Blob;
  width: number;
  height: number;
  /** False when we had to keep the original (unsupported browser, decode
   *  failure, or the re-encode came out bigger). */
  compressed: boolean;
  originalBytes: number;
  bytes: number;
}

/* ------------------------------------------------------------------ */
/* Compression                                                        */
/* ------------------------------------------------------------------ */

function canUseOffscreen(): boolean {
  return typeof OffscreenCanvas !== "undefined" && typeof createImageBitmap === "function";
}

function fitWithin(width: number, height: number, max: number): { w: number; h: number } {
  const longest = Math.max(width, height);
  if (longest <= max || longest === 0) return { w: width, h: height };
  const scale = max / longest;
  return {
    w: Math.max(1, Math.round(width * scale)),
    h: Math.max(1, Math.round(height * scale)),
  };
}

/** Decode a blob to bitmap, preferring the worker-friendly path. */
async function decode(blob: Blob): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, w: number, h: number) => void; close: () => void } | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => {
          ctx.drawImage(bitmap, 0, 0, w, h);
        },
        close: () => {
          try {
            bitmap.close();
          } catch {
            // older browsers
          }
        },
      };
    } catch {
      // fall through to <img>
    }
  }

  if (typeof Image === "undefined" || typeof URL === "undefined") return null;

  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("image decode failed"));
      el.decoding = "sync";
      el.src = url;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => {
        ctx.drawImage(img, 0, 0, w, h);
      },
      close: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

async function encode(
  source: { width: number; height: number; draw: (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, w: number, h: number) => void },
  w: number,
  h: number,
  quality: number,
): Promise<Blob | null> {
  if (canUseOffscreen()) {
    try {
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      source.draw(ctx as OffscreenCanvasRenderingContext2D, w, h);
      return await canvas.convertToBlob({ type: "image/jpeg", quality });
    } catch {
      // fall through to a DOM canvas
    }
  }

  if (typeof document === "undefined") return null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    source.draw(ctx, w, h);
    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), "image/jpeg", quality);
    });
  } catch {
    return null;
  }
}

/**
 * Downscale and JPEG-compress. Returns the original blob untouched if the
 * browser cannot do it, or if the result would be larger than the input.
 */
export async function compressImage(blob: Blob, opts: CompressOptions = {}): Promise<CompressResult> {
  const maxDimension = opts.maxDimension ?? MAX_DIMENSION;
  const quality = opts.quality ?? JPEG_QUALITY;
  const originalBytes = blob.size;

  const keepOriginal = (width = 0, height = 0): CompressResult => ({
    blob,
    width,
    height,
    compressed: false,
    originalBytes,
    bytes: originalBytes,
  });

  if (!opts.force && originalBytes > 0 && originalBytes < SKIP_COMPRESSION_BELOW_BYTES) {
    return keepOriginal();
  }

  let source: Awaited<ReturnType<typeof decode>> = null;
  try {
    source = await decode(blob);
  } catch {
    source = null;
  }
  if (!source) return keepOriginal();

  try {
    const { w, h } = fitWithin(source.width, source.height, maxDimension);
    const encoded = await encode(source, w, h, quality);
    if (!encoded || encoded.size === 0) return keepOriginal(source.width, source.height);
    if (encoded.size >= originalBytes && originalBytes > 0) {
      // Already well compressed (or tiny). Keep the original.
      return keepOriginal(source.width, source.height);
    }
    return {
      blob: encoded,
      width: w,
      height: h,
      compressed: true,
      originalBytes,
      bytes: encoded.size,
    };
  } catch {
    return keepOriginal(source.width, source.height);
  } finally {
    try {
      source.close();
    } catch {
      // ignore
    }
  }
}

/* ------------------------------------------------------------------ */
/* Storage                                                            */
/* ------------------------------------------------------------------ */

export interface SavePhotoOptions extends CompressOptions {
  /** Explicit id (e.g. to reuse an id already written into a Reading). */
  id?: string;
  at?: string;
}

/**
 * Compress and store an evidence photo. Returns the id to put in
 * `Reading.photoId` / `Visit.deferred.photoId`.
 *
 * The id is generated BEFORE the write and returned even if storage is in its
 * degraded in-memory mode, so a visit is never blocked by a full disk — the
 * clinical numbers and the decision are what must survive, and they are tiny.
 */
export async function savePhoto(
  blob: Blob,
  visitId: string,
  opts: SavePhotoOptions = {},
): Promise<string> {
  const id = opts.id ?? `ph-${newId()}`;
  const at = opts.at ?? new Date().toISOString();

  let toStore = blob;
  try {
    const result = await compressImage(blob, opts);
    toStore = result.blob;
  } catch {
    toStore = blob;
  }

  const record: StoredPhoto = { id, blob: toStore, visitId, at };

  try {
    const store = getStore();
    await store.init();
    await store.putPhoto(record);
  } catch (err) {
    if (typeof console !== "undefined") {
      console.warn("[binanet/photos] could not persist photo", id, err);
    }
  }

  return id;
}

export interface PhotoHandle {
  id: string;
  url: string;
  bytes: number;
  at: string;
  visitId: string;
  /** Revoke the object URL. Call it when the view unmounts. */
  dispose(): void;
}

/**
 * Object URL for a stored photo, with its disposer.
 *
 * Object URLs leak the whole blob until revoked, which on a 1 GB-RAM phone
 * showing a list of visits is the difference between working and being killed
 * by Android — hence the explicit disposer rather than a bare string.
 */
export async function getPhotoUrl(id: string): Promise<PhotoHandle | null> {
  if (!id) return null;
  try {
    const store = getStore();
    await store.init();
    const photo = await store.getPhoto(id);
    if (!photo || !photo.blob) return null;
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;

    const url = URL.createObjectURL(photo.blob);
    let disposed = false;
    return {
      id: photo.id,
      url,
      bytes: photo.blob.size,
      at: photo.at,
      visitId: photo.visitId,
      dispose() {
        if (disposed) return;
        disposed = true;
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      },
    };
  } catch (err) {
    if (typeof console !== "undefined") {
      console.warn("[binanet/photos] could not read photo", id, err);
    }
    return null;
  }
}

/** Rough storage picture, for a "device nearly full" warning in the UI. */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    if (typeof navigator === "undefined" || !navigator.storage?.estimate) return null;
    const est = await navigator.storage.estimate();
    return { usage: est.usage ?? 0, quota: est.quota ?? 0 };
  } catch {
    return null;
  }
}

/**
 * Ask the browser to keep our data when the device runs low. Best-effort and
 * silent — a refusal is not an error the worker can act on.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.storage?.persist) return false;
    if (navigator.storage.persisted && (await navigator.storage.persisted())) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
