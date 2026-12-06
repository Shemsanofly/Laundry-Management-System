/**
 * Camera code reading: the browser's own BarcodeDetector where it exists (Chrome on Android),
 * otherwise ZXing (loaded on first use, so it never weighs on other screens).
 */

export type CameraErrorKind = 'denied' | 'no-camera' | 'unsupported' | 'failed';

export class CameraError extends Error {
  constructor(readonly kind: CameraErrorKind) {
    super(kind);
    this.name = 'CameraError';
  }
}

interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<DetectedBarcode[]>;
}
type BarcodeDetectorCtor = {
  new (opts: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats(): Promise<string[]>;
};

function toCameraError(err: unknown): CameraError {
  const name = (err as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return new CameraError('denied');
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return new CameraError('no-camera');
  return new CameraError('failed');
}

async function nativeDetector(): Promise<BarcodeDetectorLike | null> {
  const Ctor = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (!Ctor) return null;
  try {
    const supported = await Ctor.getSupportedFormats();
    const formats = ['qr_code', 'code_128'].filter((f) => supported.includes(f));
    return formats.length ? new Ctor({ formats }) : null;
  } catch {
    return null;
  }
}

/** Starts reading codes from the rear camera into `video`. Resolves to a stop function. */
export async function startCamera(
  video: HTMLVideoElement,
  onCode: (code: string) => void,
): Promise<() => void> {
  if (!navigator.mediaDevices?.getUserMedia) throw new CameraError('unsupported');

  const detector = await nativeDetector();
  if (detector) {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
    } catch (err) {
      throw toCameraError(err);
    }
    video.srcObject = stream;
    await video.play().catch(() => undefined);
    let active = true;
    const tick = async () => {
      if (!active) return;
      if (video.readyState >= 2) {
        try {
          const found = await detector.detect(video);
          if (found[0]?.rawValue) onCode(found[0].rawValue);
        } catch {
          /* a frame that cannot be read; try the next one */
        }
      }
      if (active) window.setTimeout(() => void tick(), 200);
    };
    void tick();
    return () => {
      active = false;
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    };
  }

  const { BrowserMultiFormatReader } = await import('@zxing/browser');
  const reader = new BrowserMultiFormatReader();
  try {
    const controls = await reader.decodeFromConstraints(
      { video: { facingMode: { ideal: 'environment' } }, audio: false },
      video,
      (result) => {
        if (result) onCode(result.getText());
      },
    );
    return () => controls.stop();
  } catch (err) {
    throw toCameraError(err);
  }
}
