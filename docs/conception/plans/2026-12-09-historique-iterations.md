# Historique en itérations — plan d'implémentation

> **Pour les agents :** SOUS-SKILL REQUIS : superpowers:subagent-driven-development (recommandé) ou superpowers:executing-plans, tâche par tâche. Étapes en cases à cocher (`- [ ]`).

**But :** l'historique du plugin raconte les itérations du design (une capture où le design a changé), avec un lexique unique et un filtre par frame dans l'onglet « Toutes les versions ».

**Architecture :** le serveur cesse de créer une ligne pour une capture vide (sur demande explicite du client, pour rester compatible avec le plugin publié) et expose dans `/tree` de quoi dessiner les repères de suivi. Le plugin transforme la liste des versions en entrées d'historique (itérations et repères) par une fonction pure, puis l'accueil, le diff et l'écran de capture s'appuient dessus.

**Stack :** Hono + Vitest (backend), Preact + Tailwind 4 + Vitest (plugin), Next.js (webapp, textes seulement).

**Spec :** `docs/conception/specs/2026-12-09-historique-iterations-design.md` (option A retenue : le bouton « Capturer » garde le même texte même filtré).

## Contraintes globales

- Lexique visible : **itération** (`#N`), **Capturer**, **historique**, **frames suivies**, **Comparer** (écran « Avant / après »), **Restaurer**, **Validée** / « Marquer validée » / « Retirer la validation », **résumé** (icône ✦), **Depuis ta dernière visite**. Plus jamais visibles : checkpoint, Gold, Review, diff, Draft, et « version » au sens d'une capture — **exception assumée : les onglets « Frames » et « Toutes les versions » gardent leur libellé** (décision Hardi).
- Les noms techniques ne changent pas : table `versions`, routes `/api/checkpoints`, `status: 'draft' | 'review' | 'approved'`, messages `STORE_HISTORY_CLONE`, `PROTECT_HISTORY`…
- Un seul numéro par itération : `version_number`, affiché `#N`, identique filtré ou non.
- Couleurs : jetons `dg-*` qui suivent le thème Figma ; jamais de fond blanc ni de couleur en dur (le test `noHardcodedColors` le vérifie) ; dégradé `bg-dg-gradient` réservé à l'action principale.
- Compatibilité : le backend reste compatible avec le plugin publié (sans `skip_unchanged`, la capture se comporte exactement comme aujourd'hui).
- TypeScript strict, zéro `any` ; `figma.*` seulement dans `main.ts` ; HTTP seulement dans l'UI.
- Tests backend dans un worktree : `SUPABASE_URL=https://placeholder.supabase.co SUPABASE_ANON_KEY=placeholder SUPABASE_SERVICE_KEY=placeholder OPENAI_API_KEY=placeholder npx vitest run`.
- Vérification : `npx tsc --noEmit` + tests ; jamais `pnpm build`. Avant de demander un test dans Figma : les 2 builds du plugin (`vite build` puis `vite build --config vite.main.config.ts`, avec `VITE_API_BASE=http://localhost:3001` en local) et un grep dans `plugin/dist/` du texte attendu.

## Points d'attention pour la relecture

1. **Ancienne version vide en base** (`total_changes: 0`, sans `scope_in`/`scope_out`) : masquée de l'historique, sans casser ◀▶ ni « Depuis ta dernière visite ». Test : tâche 3.
2. **Version ancienne sans analyse** (`total_changes` absent/null) : affichée comme itération, jamais masquée. Test : tâche 3.
3. **Frame sortie du suivi puis filtrée** : le repère « X plus suivie » apparaît dans le filtre de X (appariement par `id`, `scope_out` ne porte pas de clé). Test : tâche 3.
4. **Plugin publié contre le nouveau backend** : une capture vide sans `skip_unchanged` crée toujours une ligne (201). Test : tâche 1.
5. **Restaurer depuis un onglet de frame** : restaure la page entière (comme aujourd'hui sans frame), le bouton reste visible quel que soit l'onglet. Test : tâche 5.

---

### Tâche 1 : capture vide non enregistrée (backend)

**Fichiers :**
- Modifier : `backend/src/services/version-delete.service.ts` (à côté d'`analyzeSnapshot`)
- Modifier : `backend/src/services/versioning.service.ts` (`CreateVersionInput.computeMeta`, `CreateVersionResult`, `createVersionAtomic`)
- Modifier : `backend/src/controllers/checkpoints.controller.ts` (POST `/`) et le schéma Zod `createCheckpointSchema` (champ optionnel)
- Tests : `backend/src/tests/version-delete.service.test.ts`, `backend/src/tests/versioning.service.test.ts`, `backend/src/tests/checkpoints.controller.test.ts`

**Interfaces :**
- Produit : `isEmptyCapture(prev: FigmaSnapshot | null, a: Analysis): boolean` — vrai si `prev` existe, `a.analysisJson?.totalChanges === 0` et ni `scopeIn` ni `scopeOut` non vides.
- Produit : `computeMeta` peut renvoyer `{ skip: true }` ; `CreateVersionResult` gagne la branche `{ ok: true; skipped: true; prev: PrevVersion }` (le snapshot déjà envoyé dans Storage est supprimé, rien n'est inséré).
- Produit : corps de capture `skip_unchanged?: boolean` ; réponse `200 { unchanged: true, since: number }` (`since` = `version_number` du parent).

- [ ] **Étape 1 : tests qui échouent**
  - `isEmptyCapture` : `false` sans `prev` ; `true` pour `totalChanges: 0` sans périmètre ; `false` avec `scopeIn: [{id:'1',name:'Profil'}]` ; `false` avec `scopeOut` ; `false` avec `totalChanges: 2`.
  - `createVersionAtomic` : `computeMeta` renvoie `{ skip: true }` → résultat `{ ok: true, skipped: true }`, aucun `insert`, `storage.remove` appelé avec le chemin du snapshot et du rendu.
  - Contrôleur : capture identique avec `skip_unchanged: true` → `200 { unchanged: true, since: 4 }` (parent v4) et aucune insertion ; même capture **sans** `skip_unchanged` → `201` avec `version` (compatibilité, point d'attention 4).
- [ ] **Étape 2 :** lancer `npx vitest run src/tests/version-delete.service.test.ts src/tests/versioning.service.test.ts src/tests/checkpoints.controller.test.ts` → ÉCHEC (fonction absente / 201 au lieu de 200).
- [ ] **Étape 3 :** implémenter. Dans le contrôleur, `computeMeta` renvoie `{ skip: true }` quand `body.skip_unchanged && isEmptyCapture(prevSnapshot, a)` ; sur `skipped`, pas de compteur `checkpointsCreatedTotal`, pas d'IA, pas d'email.
- [ ] **Étape 4 :** relancer les 3 fichiers puis toute la suite backend → VERT (337 + nouveaux).
- [ ] **Étape 5 :** commit `feat(backend): une capture sans changement n'est plus enregistrée (sur demande du plugin)`.

### Tâche 2 : `/tree` expose le suivi, textes backend au lexique

**Fichiers :**
- Modifier : `backend/src/controllers/versions.controller.ts` (select de `/tree`), `backend/src/types/*` (type `Version` renvoyé)
- Modifier : `backend/src/services/scope.service.ts:60`, `notification.service.ts:54-57`, `openai.service.ts:47`, `checkpoint-ai.service.ts:16`, `version-delete.service.ts:29`, `openai.service.ts:14`
- Tests : `backend/src/tests/versions.tree.test.ts`, `scope.service.test.ts`, `notification.service.test.ts`, `openai.service.test.ts`, `checkpoint-ai.service.test.ts`, `version-delete.service.test.ts`

**Interfaces :**
- Produit (champs de chaque version de `/tree`) : `total_changes: number | null` (`analysis_json->totalChanges`), `scope_in: {id,name}[] | null` (`analysis_json->scopeIn`), `scope_out: {id,name}[] | null` (`analysis_json->scopeOut`).

- [ ] **Étape 1 : tests qui échouent**
  - `versions.tree.test.ts` : le `select` demandé contient `total_changes:analysis_json->totalChanges`, `scope_in:analysis_json->scopeIn`, `scope_out:analysis_json->scopeOut`.
  - Textes : `firstCheckpointNote` → `Première itération · 2 frames suivies : A, B` ; sujet d'email `[Design Guardian] Nouvelle itération — <projet>`, titre `Nouvelle itération capturée` ; prompt `Auteur de l'itération : …` ; capture vide sans périmètre → résumé `Rien n'a changé.` (au lieu de « Aucune modification détectée. ») partout où il est produit.
- [ ] **Étape 2 :** lancer les fichiers de test ci-dessus → ÉCHEC.
- [ ] **Étape 3 :** modifier le `select` et les textes.
- [ ] **Étape 4 :** suite backend complète → VERT.
- [ ] **Étape 5 :** commit `feat(backend): /tree expose le suivi des frames ; textes au mot « itération »`.

### Tâche 3 : entrées d'historique (plugin, logique pure)

**Fichiers :**
- Créer : `plugin/src/history.ts`, `plugin/src/history.test.ts`
- Modifier : `plugin/src/store.ts` (`Version` : `total_changes?`, `scope_in?`, `scope_out?`)

**Interfaces :**
- Consomme : champs de la tâche 2.
- Produit :
  ```ts
  export type HistoryEntry =
    | { kind: 'iteration'; version: Version; frames: FrameSummary[] }      // frames touchées (filtrées si filtre)
    | { kind: 'marker'; version: Version; text: string };                 // « Profil suivie », « Brouillon plus suivie »
  export function historyEntries(versions: readonly Version[], filter: { key: string; id: string } | null): HistoryEntry[]; // récent en haut
  export function isIteration(v: Version): boolean;
  export function iterationsOf(versions: readonly Version[], filter: { key: string; id: string } | null): Version[]; // ancien→récent, pour ◀▶
  ```
  Règles : v1 (`parent_id === null`) = itération, frames = toutes ; `total_changes > 0` = itération (frames `status === 'modified'`), suivie de ses repères ; `total_changes === 0` avec périmètre = repères seuls ; `total_changes === 0` sans périmètre = masquée ; `total_changes` absent/null = itération. Repère d'entrée : frames `status === 'initial'` hors v1 → `"<nom> suivie"` (`"A, B suivies"` si plusieurs) ; sortie : `scope_out` → `"<nom> plus suivie"`. Filtre : itération gardée si une frame touchée a `key === filter.key` ; repère gardé si la frame entrée a cette clé ou si `scope_out` contient `filter.id`.
- `frameHistory` et `hasFrameNav`/`defaultHomeTab` de `frameNav.ts` deviennent inutiles (supprimés tâche 4).

- [ ] **Étape 1 : tests qui échouent** (`history.test.ts`) :
  - v1 + v2 (2 changements sur Accueil) + v3 (Profil entre, 0 changement) + v4 (vide) → entrées `[marker v3 "Profil suivie", iteration v2, iteration v1]` ; v4 absente (point 1).
  - version avec `total_changes: undefined` → itération (point 2).
  - v5 : 1 changement + `scope_out: [{id:'9', name:'Brouillon'}]` → `[iteration v5, marker v5 "Brouillon plus suivie"]` dans l'ordre affiché.
  - filtre `{key:'k-brouillon', id:'9'}` → contient le repère « Brouillon plus suivie » (point 3).
  - filtre Panier : seules les itérations où Panier est `modified`/v1 ; numéros inchangés (`version.version_number` 5, 3, 1).
  - `iterationsOf` exclut repères et versions vides, ordre ancien→récent.
- [ ] **Étape 2 :** `npx vitest run src/history.test.ts` → ÉCHEC (module absent).
- [ ] **Étape 3 :** implémenter `history.ts`.
- [ ] **Étape 4 :** `npx vitest run` (plugin) → VERT.
- [ ] **Étape 5 :** commit `feat(plugin): historique en itérations et repères de suivi (logique pure)`.

### Tâche 4 : accueil — filtre dans « Toutes les versions », lignes d'itération, sélecteur de page

Révision Hardi (2026-12-09) : les onglets « Frames » et « Toutes les versions » restent tels quels ;
pas d'écran « Frames suivies » à part ; `FrameHistory.tsx` conservé.

**Fichiers :**
- Modifier : `plugin/src/store.ts` (nouveau `filter: { key: string; id: string; name: string } | null` + `setFilter`, remis à `null` par `setAsset`)
- Modifier : `plugin/src/ui/screens/Home.tsx`, `plugin/src/ui/screens/FrameHistory.tsx`, `plugin/src/ui/components/VersionRow.tsx`, `plugin/src/ui.css` (options du sélecteur de page)
- Modifier : `plugin/src/frameNav.ts` — `frameHistory` remplacé par `iterationsOf(versions, {key,id})` dans `FrameHistory` (+ tests ajustés)
- Tests : `plugin/src/store.test.ts`, `plugin/src/frameNav.test.ts`

**Interfaces :**
- Consomme : `historyEntries`, `iterationsOf` (tâche 3).
- Produit : `useAppStore.filter`, `setFilter`.

Comportement :
- Onglet **Frames** : inchangé ; un clic sur une frame ouvre `FrameHistory`, qui affiche `historyEntries(visible, {key,id})` (itérations + repères de cette frame) et pose `siblings = iterationsOf(visible, {key,id})`.
- Onglet **Toutes les versions** : puces `Toutes` + une par frame suivie (ordre des `FRAMES_LIST`), **seulement dans cet onglet**, au-dessus de la liste `historyEntries(visible, filter)`. Puce active : `bg-dg-accent-soft border-dg-accent-line text-dg-accent-text font-semibold` ; inactive : `border-dg-border text-dg-text-2`.
- Ligne d'itération (`VersionRow`) : résumé (sinon `Itération #N`), puis `#N · auteur · date · frames touchées` ; point `bg-dg-success` + puce « Validée » si `status === 'approved'`, sinon point `bg-dg-text-3` (plus de jaune « Review ») ; menu ⋯ : Comparer · Voir dans Figma (si 1 frame) · Marquer validée / Retirer la validation · Supprimer l'itération.
- Ligne de repère : rond pointillé `border-dg-text-3`, texte `text-dg-text-3` 11 px, `· date`, non cliquable.
- Ouvrir une itération depuis « Toutes les versions » : `setSiblings(iterationsOf(visible, filter))`, `setDiffVersion(v)`, `setScreen('diff')`.
- Bouton de capture : `captureLabel(tracked)` inchangé, même filtré (option A).
- **Sélecteur de page sans fond blanc** : la liste déroulante native s'ouvre en blanc dans Figma. Règle dans `ui.css` : `select, option { background-color: var(--color-dg-bg); color: var(--color-dg-text); }` et `color-scheme` suivant le thème (`.figma-dark { color-scheme: dark }`, `.figma-light { color-scheme: light }`). À vérifier dans Figma thème sombre ; si la liste reste blanche, remplacer le `<select>` par un menu maison (`role="listbox"`, `bg-dg-bg`, même style que le menu ⋯).
- « Marquer validée » depuis le menu : même appel que l'interrupteur du diff (tâche 5, `nextValidation`).

- [ ] **Étape 1 : tests qui échouent** : `store.test.ts` — `setFilter({key:'k',id:'1',name:'Panier'})` puis `setAsset(...)` → `filter === null`.
- [ ] **Étape 2 :** `npx vitest run src/store.test.ts` → ÉCHEC.
- [ ] **Étape 3 :** implémenter store, puces, lignes, `FrameHistory`, règle CSS ; supprimer `frameHistory`/`frameStats` s'ils n'ont plus d'appelant.
- [ ] **Étape 4 :** `npx tsc --noEmit` et `npx vitest run` → VERT (dont `noHardcodedColors`).
- [ ] **Étape 5 :** commit `feat(plugin): filtre par frame dans « Toutes les versions », lignes d'itération, sélecteur de page aux couleurs du plugin`.

### Tâche 5 : Comparer (diff) — onglets de frames, Validée, Restaurer

**Fichiers :**
- Modifier : `plugin/src/ui/diff/DiffScreen.tsx`, `plugin/src/frameNav.ts` (`restoreAllowedInDiff` supprimé)
- Modifier : `plugin/src/ui/diff/diffReducer.ts` si le statut y vit
- Créer/étendre : test pur dans `plugin/src/frameNav.test.ts` (ou `history.test.ts`)

**Interfaces :**
- Produit : `nextValidation(status: Version['status']): Version['status']` — `'approved'` → `'draft'`, sinon → `'approved'` (une version `review` devient validée).
- Produit : `initialTab(frames: FrameSummary[], filter: { key: string } | null): string | null` — clé du filtre si elle est parmi les frames touchées, sinon la 1re frame touchée, sinon `null`.

Comportement (écran 4) :
- En-tête : `Itération #N`, sous-titre `auteur · il y a …`, ◀ ▶ dans `siblings`.
- Onglets `<nom> · <changements>` (une par frame touchée : `status !== 'unchanged'`) ; l'onglet pilote `store.frame` (rendu, cadres, cache) ; l'écran intermédiaire « frames touchées » disparaît ; ◀ ▶ recalcule l'onglet avec `initialTab`.
- Bouton « Voir dans Figma » (icône cible) pour l'onglet courant.
- Pied : **Restaurer** (page entière, toujours visible, confirmation existante — point 5) · **Marquer validée** / **Retirer la validation** (utilise `nextValidation`, envoie `PROTECT_HISTORY` avec `gold: next === 'approved'`).
- Retour : l'écran d'origine (accueil avec son filtre, ou historique de la frame) — comportement actuel.

- [ ] **Étape 1 : tests qui échouent** : `nextValidation('draft') === 'approved'`, `nextValidation('review') === 'approved'`, `nextValidation('approved') === 'draft'` ; `initialTab([A,P], {key:'P'}) === 'P'`, `initialTab([A], {key:'P'}) === 'A'`, `initialTab([], null) === null`.
- [ ] **Étape 2 :** lancer le fichier → ÉCHEC.
- [ ] **Étape 3 :** implémenter les fonctions puis l'écran.
- [ ] **Étape 4 :** `npx tsc --noEmit` + `npx vitest run` → VERT.
- [ ] **Étape 5 :** commit `feat(plugin): Comparer — onglets de frames, Validée, Restaurer toujours disponible`.

### Tâche 6 : capture — « Itération #N capturée » et « Rien n'a changé »

**Fichiers :**
- Modifier : `plugin/src/ui/screens/Checkpoint.tsx`, `plugin/src/frameNav.ts` (`captureLabel` inchangé)
- Test : `plugin/src/frameNav.test.ts` (ou `history.test.ts`)

**Interfaces :**
- Consomme : réponse `200 { unchanged: true, since: number }` (tâche 1).
- Produit : `captureOutcome(res: { unchanged?: boolean; since?: number; version?: Version }): { kind: 'unchanged'; since: number } | { kind: 'saved'; version: Version }`.

Comportement (écrans 5 et 6) :
- La requête envoie `skip_unchanged: true`.
- `unchanged` : écran « Rien n'a changé » / « depuis l'itération #<since>. Aucune itération créée. » / bouton secondaire « Retour à l'historique ». Aucun `STORE_HISTORY_CLONE` ni `RENDER_FRAMES` (une capture identique ne crée pas de copie `dg/_history` : les empreintes de frame n'ont pas changé).
- `saved` : « Itération #N capturée », frames qui ont changé, « ✦ Résumé en cours… » tant que le résumé manque ; boutons : **Comparer** (principal) · Annuler la capture · Terminé.

- [ ] **Étape 1 : tests qui échouent** : `captureOutcome({unchanged:true, since:5})` → `{kind:'unchanged', since:5}` ; `captureOutcome({version})` → `{kind:'saved', version}`.
- [ ] **Étape 2 :** lancer → ÉCHEC.
- [ ] **Étape 3 :** implémenter.
- [ ] **Étape 4 :** `npx tsc --noEmit` + `npx vitest run` → VERT.
- [ ] **Étape 5 :** commit `feat(plugin): « Rien n'a changé » au lieu d'une itération vide`.

### Tâche 7 : lexique partout + CLAUDE.md

**Fichiers :**
- Modifier : tout texte visible restant du plugin (`plugin/src/ui/**`, `deleteConfirmText` → « Supprimer l'itération #N ? L'itération #M sera comparée à la #P… », aria-labels), `plugin/src/ui/plans.ts` (+ `plans.test.ts`), `frontend/app/pricing/page.tsx`, `frontend/app/demo/page.tsx`, `CHANGELOG.md`
- Modifier : `CLAUDE.md` — section « Lexique (figé) » copiée de la spec

- [ ] **Étape 1 :** mettre à jour les tests de textes existants (`frameNav.test.ts` pour `deleteConfirmText`, `plans.test.ts`) aux nouveaux mots → ÉCHEC.
- [ ] **Étape 2 :** changer les textes → VERT.
- [ ] **Étape 3 : vérification** :
  `grep -rniE "checkpoint|gold|review|\bdiff\b|\bversions?\b|draft" plugin/src/ui frontend/app --include=*.tsx | grep -vE "^\S+:\s*(import|//|\*)"`
  Attendu : aucune chaîne **visible** (seuls restent identifiants, imports, commentaires, noms de routes, et l'onglet « Toutes les versions »).
- [ ] **Étape 4 :** les 2 builds du plugin, puis `grep -c "Rien n’a changé\|Rien n'a changé" plugin/dist/index.html` ≥ 1 et `grep -c "Gold" plugin/dist/index.html` = 0.
- [ ] **Étape 5 :** commit `docs: lexique du plugin figé ; textes au mot « itération »`.

## Ordre de livraison

Tâches 1–2 (backend) sont rétrocompatibles et peuvent partir seules en production. Tâches 3–7 (plugin + webapp) ensuite, dans la même PR vers `master` ; publication Community après test dans Figma.
