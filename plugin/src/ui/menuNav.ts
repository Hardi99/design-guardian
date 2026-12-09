/** Touche pressée dans un menu → index du choix à focaliser (en boucle), ou null si la touche ne navigue pas. */
export function menuKeyIndex(key: string, current: number, count: number): number | null {
  if (count === 0) return null;
  switch (key) {
    case 'ArrowDown': return current < 0 ? 0 : (current + 1) % count;
    case 'ArrowUp':   return current < 0 ? count - 1 : (current - 1 + count) % count;
    case 'Home':      return 0;
    case 'End':       return count - 1;
    default:          return null;
  }
}

/** Le menu dépasserait le bas de la zone visible (liste qui défile) → il s'ouvre vers le haut. */
export function menuOpensUp(triggerBottom: number, menuHeight: number, areaBottom: number): boolean {
  return triggerBottom + menuHeight > areaBottom;
}
