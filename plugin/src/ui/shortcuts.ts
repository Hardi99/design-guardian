// Raccourci clavier du plugin. Un plugin ne peut pas déclarer de raccourci global dans Figma :
// il ne marche que quand la fenêtre du plugin a le focus. Un seul, pour l'action la plus fréquente.
type Key = { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; repeat: boolean };

/** Ctrl+Entrée (Windows) ou ⌘+Entrée (Mac) : Capturer. */
export function isCaptureShortcut(e: Key): boolean {
  return e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !e.repeat;
}

/** Texte du raccourci, affiché dans l'infobulle du bouton. */
export function captureHint(platform: string): string {
  return /Mac|iPhone|iPad/.test(platform) ? '⌘+Entrée' : 'Ctrl+Entrée';
}
