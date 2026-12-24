// Valeurs du détail d'un calque (écran « Comparer »), prêtes à lire.

/** 102.00001525 → « 102 », 12.5 → « 12,5 » : 2 décimales au plus (précision du diff : 0,01 px). */
export function num(v: number, sign = false): string {
  const r = Math.round(v * 100) / 100;
  return `${sign && r > 0 ? '+' : ''}${String(r === 0 ? 0 : r).replace('.', ',')}`;
}

/** Couleurs d'une valeur qui n'est QUE ça (« #7F91BA, #4B4B8D » : un dégradé), sinon null. */
export function hexColors(value: string): string[] | null {
  const parts = value.split(', ');
  return parts.every(p => /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(p)) ? parts : null;
}

/** Fond CSS de la pastille : couleur unie, ou dégradé. */
export function swatch(colors: readonly string[]): string {
  return colors.length > 1 ? `linear-gradient(90deg, ${colors.join(', ')})` : colors[0];
}
