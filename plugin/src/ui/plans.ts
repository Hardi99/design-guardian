// Offre affichée dans le plugin. Plus aucune limite en Free (2026-12-09) : Pro ne débloque rien
// côté serveur pour l'instant, donc on n'y annonce aucune fonction (le test l'impose).
export const PLANS: ReadonlyArray<{ plan: string; price: string; features: string[] }> = [
  { plan: 'Free', price: '0 €',       features: ['Itérations illimitées', 'Comparaison au 0,01 px', 'Résumés IA', 'Restauration sur le canvas'] },
  { plan: 'Pro',  price: '12 €/mois', features: ['Tout ce qu\'offre Free', 'Soutient le développement du plugin'] },
];

// Le plugin ne connaît pas l'URL de la webapp : le backend redirige vers sa page tarifs.
export const pricingUrl = (apiBase: string) => `${apiBase}/api/link/pricing`;
