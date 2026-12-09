# Historique en itérations — conception

Date : 2026-12-09 · Statut : validée par Hardi (maquette « dg_maquette_complete_plugin_iterations »)

## Pourquoi

Ulysse (designer, utilisateur réel) : une capture = **une itération**, une évolution du design, l'équivalent
d'un commit qu'on compare. Aujourd'hui l'historique est confus :

- une « version » est une capture de toute la page, même quand rien n'a changé (« Aucune modification
  détectée. ») ou quand on a seulement commencé à suivre une frame ;
- deux onglets se recoupent (« Frames » avec cases à cocher + nombre de versions, « Toutes les versions ») ;
- ouvrir une version de page passe par un écran intermédiaire qui liste les frames touchées ;
- le vocabulaire change d'un écran à l'autre (checkpoint, version, Gold, diff).

But : un designer ouvre le plugin et lit tout de suite **comment son design a évolué**.

## Lexique (figé — à reporter dans CLAUDE.md)

| Idée | Mot | Remplace |
|---|---|---|
| Ce qu'on enregistre | **itération** (`#5`) | version, checkpoint |
| L'action | **Capturer** | Sauvegarder, Créer un checkpoint |
| La liste d'une page | **historique** (onglet « Toutes les versions » gardé tel quel) | timeline |
| Frames surveillées | **frames suivies** · suivre / ne plus suivre | tracked, scope |
| Voir les changements | **Comparer** (écran « Avant / après ») | diff |
| Revenir en arrière | **Restaurer** | — |
| Itération protégée | **Validée** · Marquer validée | Gold |
| Texte des changements | **résumé** (icône ✦) | Résumé IA, patch note |
| Carte d'accueil | **Depuis ta dernière visite** | — |

Le lexique vaut partout : plugin, textes générés par le backend (résumés, notifications, prompts IA),
webapp (tarifs, démo), README/CHANGELOG. Les noms techniques (table `versions`, routes `/api/checkpoints`,
`status: 'approved'`) **ne changent pas** : seul ce que voit l'utilisateur change.

## Règles

1. **Itération = capture où le design a changé.** Capture sans aucun changement ni changement de suivi →
   rien n'est créé ; le plugin affiche « Rien n'a changé depuis l'itération #N ».
2. **Suivre / ne plus suivre une frame = repère**, pas une itération. Une capture qui ne fait que changer le
   suivi est enregistrée (elle fixe le point de départ de la frame) mais s'affiche comme un repère
   (« Profil suivie », « Brouillon plus suivie »). Une capture qui change le design ET le suivi s'affiche
   comme une itération, suivie du repère.
3. **Un seul numéro, celui de la page (`version_number`), partout.** Filtrer sur une frame garde ces numéros,
   avec des trous (#5, #3, #1).
4. **Validée** remplace le cycle Draft → Review → Gold : un simple interrupteur (non validée ↔ validée).
   Les versions existantes en `review` s'affichent comme non validées. Marquer validée protège les copies
   d'historique comme Gold aujourd'hui (`PROTECT_HISTORY`).

## Écrans (maquette validée)

Couleurs : **jetons du plugin qui suivent le thème Figma** (`bg-dg-bg`, `dg-raised`, `dg-text-2`…), jamais
de fond blanc imposé ; accent rose et dégradé magenta → violet de la marque pour l'action principale, la
carte résumé, la frame sélectionnée et les cases cochées (comme aujourd'hui).

1. **Accueil** (révisé le 2026-12-09 par Hardi : on garde les deux onglets tels qu'ils sont)
   - En-tête : sélecteur de page **sans fond blanc** (liste déroulante aux couleurs du plugin, thème
     Figma), badge Free/Pro, menu ⋯.
   - Carte « Depuis ta dernière visite » / résumé (inchangée).
   - Onglets **« Frames »** et **« Toutes les versions »** (libellés inchangés, exception assumée au lexique).
   - Onglet **Frames** : inchangé (cases, frame sélectionnée mise en avant, clic → historique de la frame).
   - Onglet **Toutes les versions** : puces de filtre **Toutes** + une par frame suivie (ordre du panneau
     Calques), **uniquement dans cet onglet** ; chronologie (récent en haut) : point gris = itération,
     point vert + puce « Validée » = validée, rond pointillé = repère. Ligne : résumé, puis
     `#N · auteur · date · frames touchées`, menu ⋯.
   - Pied : bouton dégradé « Capturer Accueil » / « Capturer 3 frames » — même texte filtré ou non (option A).
2. **Filtré sur une frame** (onglet Toutes les versions) : itérations où la frame est apparue ou a changé
   + ses repères (« Panier suivie »), numéros de page inchangés.
3. **Historique d'une frame** (depuis l'onglet Frames) : écran actuel conservé, avec les mêmes lignes
   d'itération et repères que le filtre.
4. **Comparer (itération #N)** : en-tête `Itération #N`, auteur · date, ◀ ▶ (dans la liste courante,
   filtrée ou non). Un onglet par frame touchée (`Accueil · 2`) — l'écran intermédiaire disparaît ; filtré
   sur une frame, l'onglet de cette frame est ouvert. Image avant/après, résumé, propriétés modifiées.
   Pied : Restaurer · Marquer validée.
5. **Après « Capturer »** : « Itération #6 capturée », frames qui ont changé, « Résumé en cours… »,
   Comparer (principal) · Annuler la capture · Terminé.
6. **Capture sans changement** : « Rien n'a changé depuis l'itération #5. Aucune itération créée. » ·
   Retour à l'historique.
7. **Supprimer** (menu ⋯) : « Supprimer l'itération #3 ? L'itération #5 sera comparée à la #2… ».
8. **Premier lancement** (historique vide) : carte « Ton design a maintenant une mémoire » + cases des frames
   directement sur l'accueil + Capturer.

Menu ⋯ d'une ligne : Comparer · Voir dans Figma (si une seule frame touchée) · Marquer validée / Retirer
la validation · Supprimer l'itération.

## Approches envisagées

- **A. Tout côté plugin (retenue en partie)** : regroupement, repères, filtre et numérotation calculés à
  partir de `/tree` (déjà `frames[]` par version). Pas de migration.
- **B. Ne plus créer la ligne côté serveur pour une capture vide (retenue pour la règle 1)** : seul le
  serveur connaît le diff au moment de la capture ; le plugin ne peut pas le savoir avant.
- **C. Nouveau type « événement » en base** : écarté — une capture de changement de suivi reste une version
  (point de départ nécessaire au diff suivant) ; l'afficher comme repère suffit.

## Ce qui change dans le code

Backend
- Capture (`POST /api/checkpoints`) : si `totalChanges === 0` et aucun changement de suivi (pas de v1) →
  ne rien insérer, répondre `200 { unchanged: true, since: <version_number du parent> }`.
- `/tree` expose de quoi dessiner les repères : frames entrées (`status: 'initial'` hors v1) et frames
  sorties (`scopeOut` de l'analyse) par version.
- Textes : « version » → « itération » dans `scopeNote`/`firstCheckpointNote`, notifications, prompt IA ;
  plus jamais « Aucune modification détectée. » stocké comme résumé.

Plugin
- Pur et testé (`frameNav.ts` ou nouveau `history.ts`) : `historyEntries(versions, frameKey|null)` →
  liste ordonnée d'entrées `{kind: 'iteration' | 'marker', …}` ; libellés de repère ; frames d'onglet.
- `Home.tsx` : onglets conservés ; puces de filtre dans l'onglet « Toutes les versions » seulement ;
  liste d'entrées ; sélecteur de page sans fond blanc.
- `FrameHistory.tsx` conservé (lignes d'itération + repères) ; suppression de l'écran « frames touchées »
  du diff.
- `DiffScreen` : onglets de frames, titre `Itération #N`, statut = interrupteur Validée.
- `Checkpoint.tsx` : réponse `unchanged` → écran « Rien n'a changé » et abandon des copies
  `dg/_history` en attente de cette capture.
- `VersionRow` : `#N`, puce Validée, menu à jour.
- Textes : tout le lexique ci-dessus.

Webapp : page tarifs et démo au nouveau lexique.

## Non-objectifs

- Pas de branches, pas de restauration par frame (inchangé : Restaurer agit sur la page).
- Pas de migration des données ni renommage des tables/routes.
- Pas de suppression rétroactive des versions « Aucune modification » déjà en base : elles s'affichent
  comme repères (si changement de suivi) ou sont masquées (si vides). *Choix du rédacteur.*

## Anti-objectifs (échec même si « ça marche »)

- Deux numéros différents pour la même itération.
- Une capture qui ne change rien qui apparaît quand même dans l'historique.
- Un ancien mot (checkpoint, Gold, version, diff) qui reste visible quelque part.
- Le plugin publié qui casse : le backend doit rester compatible avec le plugin actuellement sur Community
  (la réponse `unchanged` doit être lisible par l'ancien plugin, ou retardée jusqu'à la publication).

## Laissé au constructeur

- Forme exacte des champs de repère dans `/tree`.
- Compatibilité de la réponse `unchanged` avec le plugin publié (statut HTTP, champ `version` absent).
- Découpage des tâches et ordre de livraison (backend d'abord).
