import type { Asset, Version } from './store.js';
import type { FrameEntry } from './trackedFrames.js';
import type { AssetIdentity } from './fileSplit.js';

// ─── Figma native property types ─────────────────────────────────────────────

export interface FigmaColor { r: number; g: number; b: number; a: number }

export interface FigmaGradientStop { position: number; color: FigmaColor }

export interface FigmaFill {
  type: string;
  color?: FigmaColor;
  opacity?: number;
  visible?: boolean;
  // Gradient
  gradientStops?: FigmaGradientStop[];
  gradientAngle?: number; // simplified: 0-360°
  // Image (hash de référence — octets non stockés, cf. spec image-fills)
  imageHash?: string;
  scaleMode?: string; // 'FILL' | 'FIT' | 'CROP' | 'TILE'
}

export interface FigmaStroke { type: string; color?: FigmaColor; opacity?: number; visible?: boolean }
export interface FigmaVectorPath { windingRule: 'EVENODD' | 'NONZERO'; data: string }

export interface FigmaEffect {
  type: 'DROP_SHADOW' | 'INNER_SHADOW' | 'LAYER_BLUR' | 'BACKGROUND_BLUR';
  visible: boolean;
  radius: number;
  color?: FigmaColor;
  offset?: { x: number; y: number };
  spread?: number;
}

export interface NodeSnapshot {
  dg_id?: string; // identité stable (cf. spec §5) — optionnel le temps de la migration
  id: string; name: string; type: string;
  x: number; y: number; width: number; height: number; opacity: number;
  aabb?: { x: number; y: number; w: number; h: number }; // AABB visuelle absolue (rotations incluses)
  visible?: boolean;
  rotation?: number;
  fills: FigmaFill[]; strokes: FigmaStroke[];
  strokeWeight?: number; cornerRadius?: number;
  cornerRadii?: number[]; // [TL, TR, BR, BL] — présent uniquement si coins mixtes
  // Auto-layout : mode de dimensionnement de l'enfant (pour restaurer le resize en auto-layout)
  layoutSizingHorizontal?: 'FIXED' | 'HUG' | 'FILL';
  layoutSizingVertical?: 'FIXED' | 'HUG' | 'FILL';
  layoutPositioning?: 'AUTO' | 'ABSOLUTE';
  layoutMode?: 'NONE' | 'HORIZONTAL' | 'VERTICAL' | 'GRID'; // frames : ≠ NONE = auto-layout
  floating?: boolean; // posé sur la page, rangé sous la frame suivie qu'il recouvre (cf. assignFloating)
  // Auto-layout (présent seulement si layoutMode ≠ NONE) : espacement, marges, alignements.
  autoLayout?: {
    itemSpacing: number;
    paddingTop: number; paddingRight: number; paddingBottom: number; paddingLeft: number;
    primaryAxisAlignItems: string;
    counterAxisAlignItems: string;
    layoutWrap: string;
  };
  // Instance de composant : composant principal (identité = key), jeu de variantes, variantes.
  component?: { key: string; name: string; set?: string; setKey?: string; variant?: Record<string, string | boolean> };
  vectorPaths?: FigmaVectorPath[];
  effects?: FigmaEffect[];
  // TEXT-specific
  characters?: string;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: number;
  fontStyle?: string;
  fontStyleName?: string; // raw Figma fontName.style — exact round-trip for restore
  letterSpacing?: number; // px ; undefined si AUTO/PERCENT/mixed
  lineHeight?: number;    // px ; undefined si AUTO/PERCENT/mixed
  children?: NodeSnapshot[];
}

export interface FigmaSnapshot {
  figmaNodeId: string; figmaNodeName: string; capturedAt: string; root: NodeSnapshot;
  pageKeys?: string[]; // id et dg_id des nœuds de 1er niveau : le serveur distingue décochée / supprimée
}

// ─── Plugin author (from figma.currentUser) ───────────────────────────────────

export interface PluginAuthor {
  figma_id: string;
  name: string;
  avatar_url?: string;
}

// ─── Messages main.ts ↔ ui.tsx ───────────────────────────────────────────────

export type MainToUI =
  | { type: 'SNAPSHOT_READY'; snapshot: FigmaSnapshot; nodeId: string; render_svg_b64?: string; render_kind?: 'svg' | 'png'; restoredFrom?: number }
  | { type: 'AUTHOR_INFO'; author: PluginAuthor }
  | { type: 'FILE_INFO'; fileKey: string; fileName: string; pageId: string; pageName: string }
  | { type: 'PAGE_CHANGED'; pageId: string; pageName: string } // l'utilisateur a changé de page dans Figma
  | { type: 'PRESENCE'; here: string[]; elsewhere: string[]; offer: boolean } // tri d'un projet partagé (cf. fileSplit.ts)
  | { type: 'SPLIT_READY'; fileKey: string; previous: string } // nouvel id écrit dans le fichier
  | { type: 'FRAME_RENDERED'; versionId: string; key: string; b64: string; kind: 'svg' | 'png'; bg?: string } // un rendu de frame prêt (bg = fond de la frame)
  | { type: 'SELECTION'; keys: string[] } // frames sélectionnées dans Figma (clés)
  | { type: 'RENDERING'; versionIds: string[] } // versions dont un rendu est en route (cette session)
  | { type: 'INIT_ERROR'; message: string } // démarrage impossible (ex. fichier en lecture seule sans identifiant)
  | { type: 'RESTORE_COMPLETE'; applied: number; skipped: number; mode?: 'clone' | 'reapply' | 'frames'; exact?: number; partial?: number; missing?: number }
  | { type: 'ERROR'; message: string }
  | { type: 'NEW_FRAMES'; frames: Array<{ id: string; name: string }> } // capture en attente : suivre les frames apparues depuis la dernière ?
  | { type: 'LINK_TOKEN'; token: string | null }
  | { type: 'CACHED_STATE'; apiKey: string | null; plan: string | null; assets: Asset[] | null }
  | { type: 'VERSION_CACHE'; assetId: string; versions: Version[]; branches: string[] }
  | { type: 'SEEN'; assetId: string; versionNumber: number | null }
  // Page-centric : toutes les frames de la page courante, suivies ou non.
  // `capturable` est false sur une page dg/* → l'UI explique AVANT que l'utilisateur clique.
  | { type: 'FRAMES_LIST'; frames: FrameEntry[]; pageName: string; capturable: boolean; pages: Array<{ id: string; name: string }> };

// Minimal delta shape for canvas restoration (structural subset of DeltaJSON)
export interface RestorationDelta {
  modified: Array<{ nodeId: string; changes: Array<{ property: string }> }>;
  removed:  Array<{ nodeId: string }>;
  added:    Array<{ nodeId: string }>;
}

export type UIToMain =
  | { type: 'NOTIFY'; message: string; error?: boolean }
  | { type: 'REQUEST_SNAPSHOT'; restoredFrom?: number; newFrames?: 'track' | 'skip' } // restoredFrom : capture qui suit une restauration ; newFrames : réponse à NEW_FRAMES
  | { type: 'RETRY_INIT' }
  | { type: 'CHECK_PRESENCE'; identities: AssetIdentity[] }
  | { type: 'RENDER_FRAMES'; versionId: string; frames: Array<{ key: string; id: string }>; fromCopies?: boolean } // rendus par frame (après le POST) ; fromCopies = jamais la frame actuelle
  | { type: 'RETRY_RENDERS' } // à l'ouverture : relance les rendus restés en route
  | { type: 'DELETE_VERSION'; versionId: string } // version supprimée : copies et rendus en attente
  | { type: 'RENDER_DONE'; versionId: string; key: string } // rendu bien reçu par le serveur
  | { type: 'RENDER_FAILED'; versionId: string; key: string } // envoi échoué : reste en attente (prochaine ouverture), plus en route
  | { type: 'SPLIT_BEGIN' }
  | { type: 'SPLIT_DISMISS'; assetIds: string[] } // « Ignorer » : mémorisé dans le fichier
  | { type: 'SPLIT_ROLLBACK'; fileKey: string } // la séparation a échoué côté serveur : on remet l'ancien id
  | { type: 'OPEN_EXTERNAL'; url: string }
  | { type: 'RESIZE'; width: number; height: number }
  | { type: 'STORE_HISTORY_CLONE'; nodeId: string; versionId: string; versionNumber: number }
  | { type: 'DISCARD_HISTORY_COPIES' }
  | { type: 'PROTECT_HISTORY'; versionId: string; gold: boolean } // Gold : copies jamais supprimées
  | { type: 'RESTORE_TO_FIGMA'; versionId?: string; snapshot: FigmaSnapshot; render_svg_b64?: string; delta?: RestorationDelta; frameKey?: string } // frameKey : cette frame seule
  | { type: 'LINK_PERSIST_TOKEN'; token: string }
  | { type: 'PERSIST_STATE'; fileKey: string; apiKey: string; plan: string; assets: Asset[] }
  | { type: 'REQUEST_VERSION_CACHE'; assetId: string }
  | { type: 'PERSIST_VERSION_CACHE'; assetId: string; versions: Version[]; branches: string[] }
  | { type: 'REQUEST_FRAMES' }
  | { type: 'GO_TO_PAGE'; pageId: string }
  | { type: 'SHOW_ON_CANVAS'; key: string } // sélectionne la frame et zoome dessus (change de page si besoin)
  | { type: 'SET_TRACKED'; nodeIds: string[]; tracked: boolean }
  | { type: 'SWAP_SEEN'; assetId: string; versionNumber: number };
