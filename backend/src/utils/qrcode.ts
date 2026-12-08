// QR codes as SVG, and the logos shown above the payment codes.
import QRCode from "qrcode";

export type PaymentLogo = "girocode" | "paypal";

const QUIET_ZONE = 4;

// Renders text as a QR code SVG (error correction M, as the EPC GiroCode
// specification requires).
export function qrSvg(text: string): string {
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const size: number = qr.modules.size;
  const total = size + QUIET_ZONE * 2;
  let path = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (qr.modules.get(y, x)) {
        path += `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

export function qrDataUrl(text: string): string {
  return `data:image/svg+xml;base64,${btoa(qrSvg(text))}`;
}

// Logos shown above the codes, read from static/logos/ (see the README
// there; SVG or PNG). They are inlined as data URLs so PDFs need no file access.
const logoCache = new Map<PaymentLogo, string>();

function readLogo(logo: PaymentLogo): { bytes: Uint8Array; mime: string } {
  for (const [ext, mime] of [["svg", "image/svg+xml"], ["png", "image/png"]]) {
    try {
      return {
        bytes: Deno.readFileSync(
          new URL(`../../static/logos/${logo}.${ext}`, import.meta.url),
        ),
        mime,
      };
    } catch (e) {
      if (!(e instanceof Deno.errors.NotFound)) throw e;
    }
  }
  throw new Error(`Logo not found: static/logos/${logo}.svg or .png`);
}

export function logoDataUrl(logo: PaymentLogo): string {
  let url = logoCache.get(logo);
  if (!url) {
    const { bytes, mime } = readLogo(logo);
    let binary = "";
    for (const b of bytes) binary += String.fromCharCode(b);
    url = `data:${mime};base64,${btoa(binary)}`;
    logoCache.set(logo, url);
  }
  return url;
}
