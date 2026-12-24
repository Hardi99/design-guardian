// Position et rotation d'un calque : la capture est ABSOLUE (page), Figma écrit en RELATIF
// (au conteneur). Pur, testable.
export type Matrix = [[number, number, number], [number, number, number]];

const EPS = 0.01;     // px : même tolérance que le diff
const EPS_DEG = 0.02; // l'angle capturé est arrondi à 0,01°

/** Angle capturé (degrés, sens horaire), lu sur la 1re ligne de la matrice absolue. */
export function rotationOf(m: Matrix): number {
  const deg = -Math.round(Math.atan2(m[0][1], m[0][0]) * (180 / Math.PI) * 100) / 100;
  return deg === 0 ? 0 : deg;
}

/** Matrice absolue à donner au calque pour qu'il revienne à sa place capturée ; null s'il y est
 *  déjà. On tourne la matrice actuelle (au lieu d'en refaire une) : un calque en miroir le reste.
 *  `inFlow` : position calculée par l'auto-layout, seule la rotation compte. */
export function placementFor(live: Matrix, snap: { x: number; y: number; rotation?: number }, inFlow: boolean): Matrix | null {
  const [[a, b, x], [c, d, y]] = live;
  const turn = snap.rotation === undefined ? 0 : ((snap.rotation - rotationOf(live) + 540) % 360 + 360) % 360 - 180; // −180…180
  const turned = Math.abs(turn) > EPS_DEG;
  const moved = Math.abs(snap.x - x) > EPS || Math.abs(snap.y - y) > EPS;
  if (!turned && (inFlow || !moved)) return null;
  if (!turned) return [[a, b, snap.x], [c, d, snap.y]];
  // En miroir (déterminant négatif), l'angle lu sur la 1re ligne tourne dans l'autre sens.
  const t = (a * d - b * c < 0 ? -turn : turn) * Math.PI / 180;
  const cos = Math.cos(t), sin = Math.sin(t);
  return [[cos * a - sin * c, cos * b - sin * d, snap.x], [sin * a + cos * c, sin * b + cos * d, snap.y]];
}

/** Matrice absolue → relative au conteneur (inverse du conteneur × cible). */
export function relativeTo(container: Matrix, m: Matrix): Matrix {
  const [[a, b, x], [c, d, y]] = container;
  const det = a * d - b * c;
  const row = (p: number, q: number): [number, number, number] =>
    [p * m[0][0] + q * m[1][0], p * m[0][1] + q * m[1][1], p * (m[0][2] - x) + q * (m[1][2] - y)];
  return [row(d / det, -b / det), row(-c / det, a / det)];
}
