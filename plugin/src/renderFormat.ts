// Décision pure du format d'aperçu. L'export réel (exportAsync) se fait dans main.ts.
// SVG si l'export vectoriel reste léger (zoom sans perte) ; sinon PNG borné (raster/lourd).
export const SVG_MAX_B64 = 800_000;       // ~600 Ko bruts : au-delà, c'est du raster embarqué
export const PNG_MAX_B64 = 1_600_000;     // ~1,2 Mo bruts ; on descend l'échelle jusqu'à passer
export const PNG_SCALES = [2, 1, 0.5] as const;

export function chooseFormat(svgB64Len: number, svgMax = SVG_MAX_B64): 'svg' | 'png' {
  return svgB64Len <= svgMax ? 'svg' : 'png';
}

/** Longueur base64 de `bytes` octets, sans encoder (4 caractères par groupe de 3 octets). */
export function b64Length(bytes: number): number {
  return Math.ceil(bytes / 3) * 4;
}

// Fond de la frame tel que le canvas le montre. L'export l'omet quand « Afficher dans les
// exports » est décoché sur le remplissage : l'aperçu le remet dessous (sinon fond transparent).
type PaintLike = { type: string; color?: { r: number; g: number; b: number }; opacity?: number; visible?: boolean };
export function frameBackground(fills: readonly PaintLike[]): string | null {
  const top = [...fills].reverse().find(p => p.visible !== false && p.type === 'SOLID' && p.color);
  if (!top?.color) return null;
  const c = (v: number) => Math.round(v * 255);
  return `rgba(${c(top.color.r)},${c(top.color.g)},${c(top.color.b)},${top.opacity ?? 1})`;
}

export function withSvgBackground(svg: string, color: string): string {
  return svg.replace(/<svg\b[^>]*>/, m => `${m}<rect width="100%" height="100%" fill="${color}"/>`);
}

export const WEBP_QUALITY = 0.9; // ~6× plus léger qu'un PNG avec photo, perte invisible à l'œil

/** Base64 du WebP rendu par canvas.toDataURL, ou null s'il n'en est pas un (Safari n'encode pas
 *  le WebP et rend un PNG) ou s'il ne gagne rien sur le PNG. */
export function webpIfLighter(dataUrl: string, pngB64Len: number): string | null {
  const b64 = /^data:image\/webp;base64,(.+)$/.exec(dataUrl)?.[1];
  return b64 && b64.length < pngB64Len ? b64 : null;
}
