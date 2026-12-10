export const metadata = { title: 'Mentions légales — Design Guardian' };

export default function LegalNoticePage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-16 text-foreground space-y-8">
      <p><a href="/" className="text-sm text-muted-foreground hover:text-foreground">← Accueil</a></p>
      <h1 className="text-3xl font-bold">Mentions légales</h1>
      <p className="text-muted-foreground">Dernière mise à jour : 10 décembre 2026.</p>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Éditeur</h2>
        <p>
          Design Guardian est édité par Hardi TABUNA, personne physique. Directeur de la publication : Hardi TABUNA.
          Contact :{' '}
          <a href="mailto:design-guardian@proton.me" className="text-primary hover:underline">design-guardian@proton.me</a>.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Hébergement</h2>
        <ul className="list-disc pl-6 space-y-1 text-muted-foreground">
          <li>Ce site : Vercel Inc., 440 N Barranca Ave #4133, Covina, CA 91723, États-Unis.</li>
          <li>Le serveur du plugin : Railway Corporation, région Europe (Pays-Bas).</li>
          <li>Les données : Supabase, région Europe (France, Paris).</li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Propriété intellectuelle</h2>
        <p>
          Le site et le plugin Design Guardian (code, textes, logo) sont la propriété de leur éditeur. Les designs que vous
          versionnez avec le plugin restent les vôtres.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Données personnelles</h2>
        <p>
          Voir la <a href="/privacy" className="text-primary hover:underline">politique de confidentialité</a>.
        </p>
      </section>
    </div>
  );
}
