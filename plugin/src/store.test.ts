import { describe, it, expect, beforeEach } from 'vitest'
import { appStore, resetStore, INITIAL_STATE } from './store.js'
import type { PluginAuthor } from './types.js'

const { getState } = appStore

beforeEach(() => resetStore())

// ─── État initial ──────────────────────────────────────────────────────────────

describe('état initial', () => {
  it('screen = loading', () => {
    expect(getState().screen).toBe('loading')
  })

  it('toutes les données sont nulles / valeurs par défaut', () => {
    const s = getState()
    expect(s.apiKey).toBeNull()
    expect(s.plan).toBe('free')
    expect(s.author).toBeNull()
    expect(s.asset).toBeNull()
    expect(s.branch).toBe('main')
    expect(s.snapshot).toBeNull()
    expect(s.renderSvgB64).toBeUndefined()
    expect(s.initErr).toBeNull()
    expect(s.diffVersion).toBeNull()
  })
})

// ─── Setters ──────────────────────────────────────────────────────────────────

describe('setScreen', () => {
  it('passe à home', () => {
    getState().setScreen('home')
    expect(getState().screen).toBe('home')
  })

  it('cycle complet loading → home → diff → checkpoint → loading', () => {
    const screens = ['home', 'diff', 'checkpoint', 'loading'] as const
    for (const s of screens) {
      getState().setScreen(s)
      expect(getState().screen).toBe(s)
    }
  })
})

describe('setApiKey', () => {
  it('enregistre la clé', () => {
    getState().setApiKey('sk-test-abc123')
    expect(getState().apiKey).toBe('sk-test-abc123')
  })
})

describe('setPlan', () => {
  it('passe à pro', () => {
    getState().setPlan('pro')
    expect(getState().plan).toBe('pro')
  })

  it('passe à team', () => {
    getState().setPlan('team')
    expect(getState().plan).toBe('team')
  })
})

describe('setAuthor', () => {
  it('enregistre l\'auteur', () => {
    const author: PluginAuthor = { figma_id: 'u1', name: 'Alice', avatar_url: 'https://x.com/a.png' }
    getState().setAuthor(author)
    expect(getState().author).toEqual(author)
  })
})

describe('setAsset', () => {
  it('enregistre l\'asset', () => {
    getState().setAsset({ id: 'a1', name: 'Home screen', asset_type: 'ui' })
    expect(getState().asset?.id).toBe('a1')
  })

  it('accepte null pour désélectionner', () => {
    getState().setAsset({ id: 'a1', name: 'Home', asset_type: 'ui' })
    getState().setAsset(null)
    expect(getState().asset).toBeNull()
  })

  it('réinitialise la branche à main (les branches sont par-asset, pas globales)', () => {
    getState().setBranch('feat/x')
    getState().setAsset({ id: 'a2', name: 'Autre', asset_type: 'ui' })
    expect(getState().branch).toBe('main')
  })

  // Après une capture, l'historique courant est remplacé par sa version à jour (même id) :
  // le filtre et l'onglet ouvert ne doivent pas sauter.
  it('même historique mis à jour : filtre et onglet gardés', () => {
    getState().setAsset({ id: 'a1', name: 'Home', asset_type: 'ui' })
    getState().setFilter({ key: 'k', id: 'i', name: 'Panier' })
    getState().setTab({ key: 'k', id: 'i', name: 'Panier' })
    getState().setAsset({ id: 'a1', name: 'Home', asset_type: 'ui', version_count: 3 } as never)
    expect(getState().filter?.name).toBe('Panier')
    expect(getState().tab?.name).toBe('Panier')
  })

  it('autre historique : filtre remis à zéro', () => {
    getState().setAsset({ id: 'a1', name: 'Home', asset_type: 'ui' })
    getState().setFilter({ key: 'k', id: 'i', name: 'Panier' })
    getState().setAsset({ id: 'a2', name: 'Autre', asset_type: 'ui' })
    expect(getState().filter).toBeNull()
  })

  it('désélectionner réinitialise aussi la branche (évite la branche fantôme)', () => {
    getState().setBranch('feat/x')
    getState().setAsset(null)
    expect(getState().branch).toBe('main')
  })
})

describe('setBranch', () => {
  it('change la branche', () => {
    getState().setBranch('feat/dark-mode')
    expect(getState().branch).toBe('feat/dark-mode')
  })
})

describe('setSnapshot', () => {
  it('enregistre snapshot et svg ensemble', () => {
    const snap = { figmaNodeId: 'n1', figmaNodeName: 'Card', capturedAt: '2026-01-01', root: {} as never }
    getState().setSnapshot(snap, 'abc==')
    expect(getState().snapshot?.figmaNodeId).toBe('n1')
    expect(getState().renderSvgB64).toBe('abc==')
  })

  it('snapshot sans svg laisse renderSvgB64 undefined', () => {
    const snap = { figmaNodeId: 'n2', figmaNodeName: 'Button', capturedAt: '2026-01-01', root: {} as never }
    getState().setSnapshot(snap)
    expect(getState().renderSvgB64).toBeUndefined()
  })
})

describe('setInitErr', () => {
  it('enregistre un message d\'erreur', () => {
    getState().setInitErr('Impossible de joindre le serveur.')
    expect(getState().initErr).toBe('Impossible de joindre le serveur.')
  })

  it('efface l\'erreur avec null', () => {
    getState().setInitErr('erreur')
    getState().setInitErr(null)
    expect(getState().initErr).toBeNull()
  })
})

describe('setDiffVersion', () => {
  it('enregistre la version cible', () => {
    const v = { id: 'v1', version_number: 3, branch_name: 'main', parent_id: null, status: 'draft' as const, ai_summary: null, created_at: '2026-01-01', author_name: null, author_avatar_url: null }
    getState().setDiffVersion(v)
    expect(getState().diffVersion?.id).toBe('v1')
    expect(getState().diffVersion?.version_number).toBe(3)
  })
})

// ─── resetStore ───────────────────────────────────────────────────────────────

describe('resetStore', () => {
  it('remet toutes les données à l\'état initial', () => {
    // Polluer l'état
    getState().setScreen('diff')
    getState().setApiKey('sk-polluted')
    getState().setPlan('team')
    getState().setBranch('feat/test')
    getState().setInitErr('boom')

    resetStore()

    const s = getState()
    expect(s.screen).toBe(INITIAL_STATE.screen)
    expect(s.apiKey).toBe(INITIAL_STATE.apiKey)
    expect(s.plan).toBe(INITIAL_STATE.plan)
    expect(s.branch).toBe(INITIAL_STATE.branch)
    expect(s.initErr).toBe(INITIAL_STATE.initErr)
  })

  it('les actions restent fonctionnelles après reset', () => {
    resetStore()
    getState().setScreen('home')
    expect(getState().screen).toBe('home')
  })

  it('plusieurs resets successifs sont idempotents', () => {
    getState().setApiKey('key')
    resetStore()
    resetStore()
    resetStore()
    expect(getState().apiKey).toBeNull()
    expect(getState().screen).toBe('loading')
  })
})

// ─── Isolation entre tests ────────────────────────────────────────────────────

describe('isolation', () => {
  it('test A modifie l\'état', () => {
    getState().setApiKey('from-test-A')
    expect(getState().apiKey).toBe('from-test-A')
  })

  it('test B repart de zéro (beforeEach reset)', () => {
    expect(getState().apiKey).toBeNull()
  })
})

// ─── Frame courante (page-centric, Phase 3) ───────────────────────────────────

describe('frame courante', () => {
  it('null au départ ; setFrame la mémorise', () => {
    expect(getState().frame).toBeNull()
    getState().setFrame({ key: 'A', id: 'i', name: 'Accueil' })
    expect(getState().frame).toEqual({ key: 'A', id: 'i', name: 'Accueil' })
  })

  it('changer d\'asset oublie la frame (elle appartient à l\'asset précédent)', () => {
    getState().setFrame({ key: 'A', id: 'i', name: 'Accueil' })
    getState().setAsset({ id: 'a2', name: 'Autre', asset_type: 'ui' })
    expect(getState().frame).toBeNull()
  })
})

describe('filtre par frame (onglet Toutes les versions)', () => {
  it('setFilter pose le filtre ; changer d’historique le retire', () => {
    getState().setFilter({ key: 'k', id: '1', name: 'Panier' })
    expect(getState().filter).toEqual({ key: 'k', id: '1', name: 'Panier' })
    getState().setAsset({ id: 'a2', name: 'Page 2', asset_type: 'ui' })
    expect(getState().filter).toBeNull()
  })

  it('setTimeline garde les versions de la page pour l’historique d’une frame', () => {
    getState().setTimeline([])
    expect(getState().timeline).toEqual([])
  })
})

// Bug réel (09/12) : après une capture, l'accueil est recréé et affichait « 0 / 0 frames suivies »
// le temps que Figma renvoie la liste. La dernière liste reçue survit au changement d'écran.
describe('setFramesList', () => {
  it('null tant que Figma n’a rien envoyé (jamais « 0 / 0 »), puis la dernière liste reçue', () => {
    expect(getState().framesList).toBeNull()
    const list = { frames: [], pageName: 'P', capturable: true, pages: [] }
    getState().setFramesList(list)
    getState().setScreen('checkpoint')
    getState().setScreen('home')
    expect(getState().framesList).toBe(list)
  })
})
