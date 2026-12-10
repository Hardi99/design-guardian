export const metadata = { title: 'Politique de confidentialité — Design Guardian' };

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-16 text-foreground space-y-8">
      <p><a href="/" className="text-sm text-muted-foreground hover:text-foreground">← Accueil</a></p>
      <h1 className="text-3xl font-bold">Politique de confidentialité</h1>
      <p className="text-muted-foreground">Dernière mise à jour : 10 décembre 2026.</p>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Données traitées</h2>
        <p>Quand vous capturez une itération avec le plugin, nos serveurs enregistrent :</p>
        <ul className="list-disc pl-6 space-y-1 text-muted-foreground">
          <li>
            les <strong>propriétés de vos frames suivies</strong> (positions, dimensions, couleurs, contours, chemins
            vectoriels, typographie) <strong>et les textes de leurs calques</strong> — le « snapshot » ;
          </li>
          <li>une <strong>image de chaque frame modifiée</strong> (PNG ou SVG), pour l&apos;aperçu « Avant / après » ;</li>
          <li>
            l&apos;<strong>auteur</strong> de chaque itération, tel que Figma le fournit : identifiant, nom et adresse de
            l&apos;avatar ;
          </li>
          <li>un identifiant aléatoire propre à votre fichier Figma.</li>
        </ul>
        <p>
          Si vos maquettes contiennent des données personnelles (noms, coordonnées…), elles font donc partie de ce qui est
          enregistré. Nous ne stockons pas votre fichier Figma lui-même.
        </p>
        <p>
          Les <strong>copies de restauration</strong> (page <code className="text-sm bg-muted px-1 rounded">dg/_history</code>)
          sont rangées <strong>dans votre fichier Figma</strong>, pas sur nos serveurs : vous les gérez comme le reste du
          fichier.
        </p>
        <p>
          Pour un compte sur ce site : adresse email, plan d&apos;abonnement et identifiants de facturation Stripe. En cas
          d&apos;erreur technique, un rapport (message et contexte de l&apos;erreur, sans adresse IP) est transmis à notre
          outil de supervision.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Sous-traitants</h2>
        <ul className="list-disc pl-6 space-y-1 text-muted-foreground">
          <li>Supabase — base de données et stockage (France, région Paris)</li>
          <li>Railway — hébergement du serveur (Pays-Bas)</li>
          <li>Vercel — hébergement de ce site</li>
          <li>
            OpenAI — rédaction du résumé des changements (<strong>États-Unis</strong>). Seuls les changements d&apos;une
            itération lui sont envoyés (propriétés modifiées, textes des calques concernés, nom de l&apos;auteur). Ce
            transfert est encadré par l&apos;accord de traitement des données d&apos;OpenAI (clauses contractuelles types de
            la Commission européenne) ; les données envoyées par API ne servent pas à entraîner ses modèles.
          </li>
          <li>Sentry — rapports d&apos;erreurs techniques (Allemagne)</li>
          <li>Stripe — paiement et abonnements</li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Finalités et base légale</h2>
        <p>
          Fournir le service d&apos;historique, de comparaison, de résumé et de restauration (exécution du contrat),
          facturer les abonnements (exécution du contrat, obligations comptables), corriger les erreurs techniques
          (intérêt légitime). Vos designs restent votre propriété.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Conservation</h2>
        <p>
          Les itérations d&apos;un fichier sont conservées tant que vous ne les supprimez pas (une itération se supprime
          depuis le plugin). Les données d&apos;un compte sont conservées jusqu&apos;à la suppression du compte. Les pièces
          de facturation sont conservées par Stripe pendant la durée légale.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Vos droits (RGPD)</h2>
        <p>
          Vous disposez des droits d&apos;accès, de rectification, d&apos;<strong>effacement</strong>, de portabilité et
          d&apos;opposition. Vous pouvez <strong>supprimer votre compte</strong> depuis votre tableau de bord. Pour effacer
          les données d&apos;un fichier (itérations, snapshots, images), écrivez-nous : c&apos;est fait sous 30 jours.
        </p>
        <p>
          Si vous estimez que vos droits ne sont pas respectés, vous pouvez saisir la CNIL (
          <a href="https://www.cnil.fr" className="text-primary hover:underline">cnil.fr</a>).
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Contact</h2>
        <p>
          Pour toute demande (dont l&apos;effacement) :{' '}
          <a href="mailto:design-guardian@proton.me" className="text-primary hover:underline">
            design-guardian@proton.me
          </a>.
        </p>
      </section>
    </div>
  );
}
