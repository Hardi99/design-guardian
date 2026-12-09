import { withSvgBackground } from '../renderFormat';
import { decodeBase64Utf8 } from '../utils';

const encodeUtf8B64 = (s: string): string => {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin);
};

/** Pose le fond de la frame sous le rendu (cf. frameBackground). Échec → rendu inchangé. */
export async function addBackground(b64: string, kind: 'svg' | 'png', bg: string | undefined): Promise<string> {
  if (!bg) return b64;
  if (kind === 'svg') return encodeUtf8B64(withSvgBackground(decodeBase64Utf8(b64), bg));
  try {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return b64;
    ctx.fillStyle = bg; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    return canvas.toDataURL('image/png').split(',')[1] ?? b64;
  } catch { return b64; }
}
