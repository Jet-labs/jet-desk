import screenshot from 'screenshot-desktop';

// sharp is optional at runtime. Keeping the import dynamic means a production
// install without native image dependencies still boots and serves PNG frames.
let sharpModule: any = null;
let sharpChecked = false;

function getSharp(): any {
  if (sharpChecked) return sharpModule;
  sharpChecked = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    sharpModule = require('sharp');
    console.log('[Capture] sharp JPEG backend available');
  } catch (error) {
    sharpModule = null;
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`[Capture] sharp unavailable; serving PNG frames (${reason})`);
  }
  return sharpModule;
}

function pngSize(buffer: Buffer): { width: number; height: number } {
  try {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  } catch {
    return { width: 1920, height: 1080 };
  }
}

export interface CaptureOptions {
  quality?: number;   // JPEG quality 0-100
  scale?: number;     // downscale factor 0.2-1.0
  display?: number | string;
}

export interface CapturedFrame {
  buffer: Buffer;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  format: 'jpeg' | 'png';
  displayId: number | string | null;
  capturedAt: number;
  captureMs: number;
}

let loggedBackend = false;

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export async function listDisplays(): Promise<Array<{ id: number | string; name: string }>> {
  try { return await screenshot.listDisplays(); } catch { return []; }
}

/**
 * Capture one frame as JPEG.
 *
 * Always returns dimensions alongside the buffer so clients can map taps back
 * to virtual-desktop coordinates. Logging is deliberately limited to the first
 * frame/backend selection; the old code logged several lines per frame, which
 * made console mode unusable at 15 fps.
 */
export async function captureFrame(opts: CaptureOptions = {}): Promise<CapturedFrame> {
  const startedAt = Date.now();
  const quality = Math.round(clamp(opts.quality ?? 60, 10, 95, 60));
  const scale = clamp(opts.scale ?? 0.5, 0.2, 1, 0.5);

  const png = await screenshot({ format: 'png', screen: opts.display });
  const sharp = getSharp();
  const metadata = sharp ? await sharp(png).metadata() : pngSize(png);
  const sourceWidth = metadata.width || 1920;
  const sourceHeight = metadata.height || 1080;
  const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
  const targetHeight = Math.max(1, Math.round(sourceHeight * scale));

  if (!sharp) {
    return {
      buffer: png,
      width: sourceWidth,
      height: sourceHeight,
      sourceWidth,
      sourceHeight,
      format: 'png',
      displayId: opts.display ?? null,
      capturedAt: Date.now(),
      captureMs: Date.now() - startedAt,
    };
  }

  try {
    const buffer = await sharp(png)
      .resize(targetWidth, targetHeight, { kernel: 'nearest', withoutEnlargement: true })
      .jpeg({ quality, mozjpeg: true, chromaSubsampling: '4:2:0' })
      .toBuffer();

    if (!loggedBackend) {
      console.log(`[Capture] sharp JPEG backend ready (${sourceWidth}x${sourceHeight} → ${targetWidth}x${targetHeight})`);
      loggedBackend = true;
    }

    return {
      buffer,
      width: targetWidth,
      height: targetHeight,
      sourceWidth,
      sourceHeight,
      format: 'jpeg',
      displayId: opts.display ?? null,
      capturedAt: Date.now(),
      captureMs: Date.now() - startedAt,
    };
  } catch (error) {
    sharpModule = null;
    console.warn('[Capture] sharp failed; falling back to PNG:', error);
    return {
      buffer: png,
      width: sourceWidth,
      height: sourceHeight,
      sourceWidth,
      sourceHeight,
      format: 'png',
      displayId: opts.display ?? null,
      capturedAt: Date.now(),
      captureMs: Date.now() - startedAt,
    };
  }
}

/** Backwards-compatible helper used by the MJPEG endpoint. */
export async function captureScreen(opts: CaptureOptions = {}): Promise<Buffer> {
  return (await captureFrame(opts)).buffer;
}

export async function getScreenSize(display?: number | string): Promise<{ width: number; height: number }> {
  try {
    const frame = await captureFrame({ scale: 1, quality: 40, display });
    return { width: frame.sourceWidth, height: frame.sourceHeight };
  } catch {
    return { width: 1920, height: 1080 };
  }
}
