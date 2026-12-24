import { createStore } from 'zustand/vanilla'
import type { FigmaSnapshot, PluginAuthor, MainToUI } from './types.js'
import type { FrameSummary } from './frameNav.js'

// ─── Domain types ─────────────────────────────────────────────────────────────

// page_id : page Figma suivie (null = aucune capture, '' = inconnue) ; scope 'frame' = ancien modèle.
export interface Asset { id: string; name: string; asset_type: string; page_id?: string | null; scope?: 'page' | 'frame'; version_count?: number }

export interface Version {
  id: string; version_number: number; branch_name: string; parent_id: string | null;
  status: 'draft' | 'review' | 'approved';
  ai_summary: string | null; created_at: string;
  author_name: string | null; author_avatar_url: string | null;
  frames?: FrameSummary[] | null; // page-centric : résumé par frame (/tree)
  total_changes?: number | null;                        // null/absent = version ancienne sans analyse
  scope_out?: Array<{ id: string; key?: string; name: string; deleted?: boolean }> | null; // sorties du suivi (key = dg_id || id ; deleted : plus sur la page)
}

export type Screen = 'loading' | 'home' | 'frameHistory' | 'checkpoint' | 'diff'
export type Plan   = 'free' | 'pro' | 'team'

// ─── Store shape ──────────────────────────────────────────────────────────────

// Données pures — utilisées pour INITIAL_STATE et resetStore (typage strict)
interface AppData {
  screen:       Screen
  apiKey:       string | null
  plan:         Plan
  author:       PluginAuthor | null
  assets:       Asset[]
  asset:        Asset | null
  branch:       string
  snapshot:     FigmaSnapshot | null
  renderSvgB64: string | undefined
  renderKind:   'svg' | 'png' | undefined
  restoredFrom: number | undefined // capture en cours lancée par une restauration (numéro restauré)
  restoreNote:  string | null // restauration pas à l'identique : à dire sur l'écran de résultat
  initErr:      string | null
  diffVersion:  Version | null
  siblings:     Version[]   // versions de la branche courante (ordre ancien→récent) pour la nav ◀▶ du diff
  frame:        { key: string; id: string; name: string } | null // frame dont on regarde l'historique / l'onglet du diff
  filter:       { key: string; id: string; name: string } | null // filtre de l'onglet « Toutes les versions »
  tab:          { key: string; id: string; name: string } | null // onglet (frame) ouvert dans l'écran Comparer
  timeline:     Version[]   // versions de la page (ancien→récent) : historique d'une frame, avec ses repères
  splitOffer:   { here: string[]; elsewhere: string[] } | null // projet partagé avec d'autres fichiers (cf. fileSplit.ts)
  framesList:   FramesList | null // dernière liste des frames de la page reçue de Figma ; null = pas encore reçue
  selection:    string[]    // frames sélectionnées dans Figma (clés) : mises en avant dans la liste
  rendering:    string[]    // versions dont un rendu est en route dans Figma (cf. main.ts) : l'aperçu pulse
  newFrames:    Array<{ id: string; name: string }> | null // capture en attente : suivre ces nouvelles frames ?
}

export type FramesList = Omit<Extract<MainToUI, { type: 'FRAMES_LIST' }>, 'type'>

// État complet = données + actions
export interface AppState extends AppData {
  setScreen:      (s: Screen)                             => void
  setApiKey:      (key: string)                           => void
  setPlan:        (p: Plan)                               => void
  setAuthor:      (a: PluginAuthor)                       => void
  setAssets:      (a: Asset[])                             => void
  setAsset:       (a: Asset | null)                       => void
  setBranch:      (b: string)                             => void
  setSnapshot:    (s: FigmaSnapshot | null, svg?: string, kind?: 'svg' | 'png', restoredFrom?: number) => void
  setInitErr:     (e: string | null)                      => void
  setDiffVersion: (v: Version | null)                     => void
  setSiblings:    (v: Version[])                          => void
  setSplitOffer:  (o: AppData['splitOffer'])              => void
  setFramesList:  (l: FramesList)                         => void
  setRendering:   (ids: string[])                         => void
  setSelection:   (keys: string[])                        => void
  setFrame:       (f: AppData['frame'])                   => void
  setNewFrames:   (f: AppData['newFrames'])               => void
  setFilter:      (f: AppData['filter'])                  => void
  setTab:         (t: AppData['tab'])                     => void
  setTimeline:    (v: Version[])                          => void
  setRestoreNote: (n: string | null)                      => void
}

// ─── Initial state ────────────────────────────────────────────────────────────
// Typé AppData (pas Partial) : tout nouveau champ dans AppData est obligatoire ici.

export const INITIAL_STATE: AppData = {
  screen:       'loading',
  apiKey:       null,
  plan:         'free',
  author:       null,
  assets:       [],
  asset:        null,
  branch:       'main',
  snapshot:     null,
  renderSvgB64: undefined,
  renderKind:   undefined,
  restoredFrom: undefined,
  restoreNote:  null,
  initErr:      null,
  diffVersion:  null,
  siblings:     [],
  frame:        null,
  filter:       null,
  tab:          null,
  timeline:     [],
  splitOffer:   null,
  framesList:   null,
  rendering:    [],
  selection:    [],
  newFrames:    null,
}

// ─── Store ────────────────────────────────────────────────────────────────────

export const appStore = createStore<AppState>()((set) => ({
  ...INITIAL_STATE,

  setScreen:      (screen)                 => set({ screen }),
  setApiKey:      (apiKey)                 => set({ apiKey }),
  setPlan:        (plan)                   => set({ plan }),
  setAuthor:      (author)                 => set({ author }),
  setAssets:      (assets)                 => set({ assets }),
  // Changer d'asset réinitialise la branche : les branches sont PAR-asset, pas
  // globales. Sans ça, un nouvel asset hérite de la branche de l'ancien (bug fantôme).
  // …et la frame : elle appartient à l'asset précédent.
  // Même historique (mis à jour après une capture) : la vue ne bouge pas. Autre historique : on repart de zéro.
  setAsset:       (asset)                  => set(st => (asset && st.asset?.id === asset.id
    ? { asset }
    : { asset, branch: 'main', frame: null, filter: null, tab: null, timeline: [] })),
  setBranch:      (branch)                 => set({ branch }),
  setSnapshot:    (snapshot, renderSvgB64, renderKind, restoredFrom) => set({ snapshot, renderSvgB64, renderKind, restoredFrom }),
  setInitErr:     (initErr)                => set({ initErr }),
  setDiffVersion: (diffVersion)            => set({ diffVersion }),
  setSiblings:    (siblings)               => set({ siblings }),
  setSplitOffer:  (splitOffer)             => set({ splitOffer }),
  setFramesList:  (framesList)             => set({ framesList }),
  setRendering:   (rendering)              => set({ rendering }),
  setSelection:   (selection)              => set({ selection }),
  setFrame:       (frame)                  => set({ frame }),
  setNewFrames:   (newFrames)              => set({ newFrames }),
  setFilter:      (filter)                 => set({ filter }),
  setTab:         (tab)                    => set({ tab }),
  setTimeline:    (timeline)               => set({ timeline }),
  setRestoreNote: (restoreNote)            => set({ restoreNote }),
}))

// Remet les données à zéro entre chaque test (beforeEach(() => resetStore()))
export function resetStore() {
  appStore.setState(INITIAL_STATE)
}
