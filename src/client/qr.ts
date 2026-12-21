/**
 * QR codes for shared folders' invitations (Requirements: 55): drawn for the other side to scan,
 * and read with this device's camera, live or from a photo. Both libraries load only when used
 * (uqr draws, jsQR reads where the browser has no BarcodeDetector), so the app's first load does
 * not carry them; the service worker keeps them once loaded.
 */

const SVG = "http://www.w3.org/2000/svg";

/**
 * A QR code of `text` as an SVG image: dark modules on white, whatever the theme (a scanner needs
 * dark on light), with the quiet zone of four modules the standard asks for. Error correction M:
 * a screen photographed at an angle still reads.
 */
export async function qrCode(text: string, label: string): Promise<SVGSVGElement> {
  const { encode } = await import("uqr");
  const { data, size } = encode(text, { ecc: "M", border: 4 });
  let d = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) if (data[y]![x]) d += `M${x} ${y}h1v1h-1z`;
  }
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  svg.setAttribute("shape-rendering", "crispEdges");
  const back = document.createElementNS(SVG, "rect");
  back.setAttribute("width", String(size));
  back.setAttribute("height", String(size));
  back.setAttribute("fill", "#fff");
  const modules = document.createElementNS(SVG, "path");
  modules.setAttribute("d", d);
  modules.setAttribute("fill", "#000");
  svg.append(back, modules);
  return svg;
}

/** The browser's own reader (Chrome on Android, among others), as far as it is used here. */
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
type BarcodeDetectorClass = {
  new (options: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats(): Promise<string[]>;
};

/** Whether the camera can be used live: over HTTPS (or localhost), with a camera API. */
export function liveCameraPossible(): boolean {
  return window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === "function";
}

/** The longest side frames and photos are read at: enough for a code filling part of the picture, quick to read. */
const READ_SIZE = 960;

/** Reads a QR code from an image (a video frame, a photo) with jsQR; null when none is found. */
async function readWithJsQr(source: CanvasImageSource, width: number, height: number): Promise<string | null> {
  const { default: jsQR } = await import("jsqr");
  const scale = Math.min(1, READ_SIZE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, w, h);
  return jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "attemptBoth" })?.data ?? null;
}

/** The browser's own QR reader, when it has one. */
async function nativeReader(): Promise<BarcodeDetectorLike | null> {
  const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorClass }).BarcodeDetector;
  if (!Detector) return null;
  try {
    return (await Detector.getSupportedFormats()).includes("qr_code") ? new Detector({ formats: ["qr_code"] }) : null;
  } catch {
    return null;
  }
}

/**
 * Shows the back camera in `video` and reads QR codes from it, a few times a second, until
 * `found` accepts one (returns true) or the scan is stopped; then the camera is turned off.
 * Rejects when the camera cannot be opened (refused, missing, in use).
 */
export async function scanWithCamera(video: HTMLVideoElement, found: (text: string) => boolean): Promise<{ stop: () => void }> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
  let stopped = false;
  let timer: number | undefined;
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  };
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  try {
    await video.play();
  } catch {
    // Some browsers play by themselves once the stream is set; frames are read when they come.
  }
  const reader = await nativeReader();
  const tick = async () => {
    if (stopped) return;
    if (video.readyState >= 2 && video.videoWidth) {
      try {
        const text = reader ? ((await reader.detect(video))[0]?.rawValue ?? null) : await readWithJsQr(video, video.videoWidth, video.videoHeight);
        if (text && !stopped && found(text)) return stop();
      } catch {
        // A frame that could not be read: the next one.
      }
    }
    if (!stopped) timer = window.setTimeout(() => void tick(), 250);
  };
  void tick();
  return { stop };
}

/** Reads a QR code from a photo (taken with the camera, or chosen); null when none is found. */
export async function scanPhoto(file: File): Promise<string | null> {
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file);
  } catch {
    return null;
  }
  try {
    const reader = await nativeReader();
    if (reader) {
      const codes = await reader.detect(image).catch(() => []);
      if (codes[0]?.rawValue) return codes[0].rawValue;
    }
    return await readWithJsQr(image, image.width, image.height);
  } finally {
    image.close();
  }
}
