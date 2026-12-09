// Erreurs réseau → message pour l'utilisateur (français, sans jargon). Le détail technique
// (réponse du serveur, message du navigateur) part à Sentry, jamais à l'écran :
// Figma refuse sur Community les plugins qui montrent des erreurs de développeur.

/** Message affiché selon le code HTTP ; null = la requête n'a pas pu partir (hors ligne). */
export function userMessage(status: number | null): string {
  if (status === null) return 'Pas de connexion à Internet. Vérifie ta connexion, puis réessaie.';
  if (status === 401 || status === 403) return 'Accès refusé à cet historique. Ferme et rouvre le plugin.';
  if (status === 404 || status === 410) return 'Introuvable : l’élément a peut-être été supprimé. Recharge l’historique.';
  if (status === 429) return 'Trop de demandes d’un coup. Réessaie dans un instant.';
  if (status === 400 || status === 409 || status === 413 || status === 422) return 'Demande refusée. Ferme et rouvre le plugin, puis réessaie.';
  return 'Le service est momentanément indisponible. Réessaie dans un instant.';
}

/** Erreur d'appel au serveur : `message` est lisible par l'utilisateur, `detail` est pour Sentry. */
export class ApiError extends Error {
  constructor(readonly status: number | null, readonly detail: string) {
    super(userMessage(status));
    this.name = 'ApiError';
  }
}

/** Ce qu'on affiche pour une erreur attrapée : le message traduit d'une ApiError, sinon un texte générique
 *  (un bug JavaScript ne doit pas montrer « TypeError: … » ; Sentry le capte déjà). */
export function messageOf(e: unknown): string {
  return e instanceof ApiError ? e.message : 'Une erreur inattendue est survenue. Réessaie ; si ça continue, ferme et rouvre le plugin.';
}
