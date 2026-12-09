// Onglets au clavier (motif WAI-ARIA « tabs ») : un seul onglet dans l'ordre de Tab, les flèches
// passent d'un onglet à l'autre et l'activent.

/** Index de l'onglet visé par la touche ; null = touche sans effet. */
export function tabKeyIndex(key: string, current: number, count: number): number | null {
  if (count === 0) return null;
  if (key === 'ArrowRight') return (current + 1) % count;
  if (key === 'ArrowLeft') return (current - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/** onKeyDown d'un onglet : active et donne le focus au voisin. Arrête la touche pour qu'elle
 *  ne déclenche pas aussi un raccourci de la fenêtre (← → change d'itération dans Comparer). */
export function onTabKey(e: KeyboardEvent, current: number, count: number, select: (i: number) => void): void {
  const i = tabKeyIndex(e.key, current, count);
  if (i === null) return;
  e.preventDefault();
  e.stopPropagation();
  select(i);
  const tabs = (e.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLElement>('[role="tab"]');
  tabs?.[i]?.focus();
}
