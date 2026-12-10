export const metadata = { title: 'Conditions générales — Design Guardian' };

export default function TermsPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-16 text-foreground space-y-8">
      <p><a href="/" className="text-sm text-muted-foreground hover:text-foreground">← Accueil</a></p>
      <h1 className="text-3xl font-bold">Conditions générales d&apos;utilisation</h1>
      <p className="text-muted-foreground">Dernière mise à jour : 10 décembre 2026.</p>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Objet</h2>
        <p>
          Design Guardian est un plugin Figma qui garde l&apos;historique de vos frames : chaque capture où le design a
          changé devient une itération, que vous pouvez comparer (« Avant / après », précision 0,01 px), résumer et
          restaurer. Ce site sert à gérer votre compte et votre abonnement.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Comptes</h2>
        <p>
          Le plugin fonctionne sans compte. Un compte sur ce site est nécessaire pour souscrire l&apos;offre Pro ; il est
          ensuite relié au plugin. Vous êtes responsable de la confidentialité de vos accès. Vous pouvez supprimer votre
          compte à tout moment depuis votre tableau de bord.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Offres et paiement</h2>
        <p>
          Deux offres : <strong>Free</strong>, gratuite et sans limite d&apos;itérations, et <strong>Pro</strong>, payante.
          Le prix du Pro et ce qu&apos;il inclut sont ceux affichés sur la page{' '}
          <a href="/pricing" className="text-primary hover:underline">Tarifs</a> au moment de la souscription. Le paiement
          est traité par Stripe. La résiliation est possible à tout moment depuis le portail de facturation ;
          l&apos;abonnement reste actif jusqu&apos;à la fin de la période en cours.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Propriété</h2>
        <p>
          Vous conservez l&apos;entière propriété de vos designs et de leurs snapshots. Nous n&apos;acquérons aucun droit
          dessus au-delà de l&apos;hébergement nécessaire au service.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Responsabilité</h2>
        <p>
          Le service est fourni « en l&apos;état ». Nous mettons en œuvre des moyens raisonnables de disponibilité et de
          sauvegarde, sans garantie d&apos;absence d&apos;interruption. Notre responsabilité est limitée au montant payé sur les
          12 derniers mois.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Droit applicable</h2>
        <p>Les présentes conditions sont régies par le droit français.</p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Contact</h2>
        <p>
          <a href="mailto:design-guardian@proton.me" className="text-primary hover:underline">
            design-guardian@proton.me
          </a>
        </p>
      </section>
    </div>
  );
}
