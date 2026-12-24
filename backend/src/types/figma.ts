// Types mirroring Figma plugin API output
// These match what node.fills, node.absoluteTransform, etc. return in main.ts

export interface FigmaColor {
  r: number; // 0-1
  g: number; // 0-1
  b: number; // 0-1
  a: number; // 0-1
}

export interface FigmaGradientStop {
  position: number; // 0-1
  color: FigmaColor;
}

export interface FigmaFill {
  type: 'SOLID' | 'GRADIENT_LINEAR' | 'GRADIENT_RADIAL' | 'GRADIENT_ANGULAR' | 'GRADIENT_DIAMOND' | 'IMAGE' | 'PATTERN';
  color?: FigmaColor;
  opacity?: number;
  visible?: boolean;
  gradientStops?: FigmaGradientStop[];
  gradientAngle?: number; // simplified 0-360°
  imageHash?: string;     // fill IMAGE : référence de l'image
  scaleMode?: string;     // fill IMAGE : FILL | FIT | CROP | TILE
}

export interface FigmaStroke {
  type: 'SOLID' | 'GRADIENT_LINEAR' | 'GRADIENT_RADIAL';
  color?: FigmaColor;
  opacity?: number;
  visible?: boolean;
}

export interface FigmaVectorPath {
  windingRule: 'EVENODD' | 'NONZERO';
  data: string; // SVG path data string
}

export interface FigmaEffect {
  type: 'DROP_SHADOW' | 'INNER_SHADOW' | 'LAYER_BLUR' | 'BACKGROUND_BLUR';
  visible: boolean;
  radius: number;
  color?: FigmaColor;
  offset?: { x: number; y: number };
  spread?: number;
}

// Snapshot of a single Figma node, extracted in main.ts via native Figma API
export interface NodeSnapshot {
  dg_id?: string; // identité stable (survit au restore par clone) — cf. node-match
  id: string;
  name: string;
  type: string;
  // Absolute position
  x: number;
  y: number;
  width: number;
  height: number;
  aabb?: { x: number; y: number; w: number; h: number }; // AABB visuelle absolue (rotations incluses)
  // Visual properties
  opacity: number;
  visible?: boolean;
  rotation?: number;
  fills: FigmaFill[];
  strokes: FigmaStroke[];
  strokeWeight?: number;
  cornerRadius?: number;
  cornerRadii?: number[]; // [TL, TR, BR, BL] — présent uniquement si coins par-coin (mixed)
  // Auto-layout (pour la significativité : distinguer géométrie authored vs dérivée)
  layoutSizingHorizontal?: 'FIXED' | 'HUG' | 'FILL';
  layoutSizingVertical?: 'FIXED' | 'HUG' | 'FILL';
  layoutPositioning?: 'AUTO' | 'ABSOLUTE';
  layoutMode?: 'NONE' | 'HORIZONTAL' | 'VERTICAL' | 'GRID'; // frames : ≠ NONE = auto-layout (ses enfants sont « de flux »)
  // Posé sur la PAGE (hors frame) mais sur une frame suivie : rangé sous elle pour rester capturé,
  // son vrai parent reste la page (cf. plugin assignFloating, diff flatten).
  floating?: boolean;
  // Auto-layout (présent seulement si layoutMode ≠ NONE) : espacement, marges, alignements.
  autoLayout?: {
    itemSpacing: number;
    paddingTop: number; paddingRight: number; paddingBottom: number; paddingLeft: number;
    primaryAxisAlignItems: string;
    counterAxisAlignItems: string;
    layoutWrap: string;
  };
  // Instance de composant : composant principal (identité = key), jeu de variantes, variantes.
  component?: {
    key: string;
    name: string;
    set?: string; setKey?: string;
    variant?: Record<string, string | boolean>;
  };
  effects?: FigmaEffect[];
  // TEXT-specific
  characters?: string;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: number;
  fontStyle?: string;
  fontStyleName?: string; // raw Figma fontName.style — exact round-trip for restore
  letterSpacing?: number; // px (résolu) ; undefined si AUTO/PERCENT/mixed
  lineHeight?: number;    // px (résolu) ; undefined si AUTO/PERCENT/mixed
  // For VECTOR nodes
  vectorPaths?: FigmaVectorPath[];
  // Recursive children
  children?: NodeSnapshot[];
}

// The full snapshot payload sent from the Figma plugin
export interface FigmaSnapshot {
  figmaNodeId: string;
  figmaNodeName: string;
  capturedAt: string;
  root: NodeSnapshot;
  pageKeys?: string[]; // id et dg_id des nœuds de 1er niveau de la page : frame décochée ≠ supprimée
}

// A single property change between two snapshots
export interface PropertyChange {
  property: string;
  oldValue: unknown;
  newValue: unknown;
  delta?: string;
}

export type FrameStatus = 'initial' | 'modified' | 'unchanged';

// Page-centric : résumé d'UNE frame suivie à une version. `key` = identité stable (dg_id,
// repli id Figma) — c'est elle qui relie les versions d'une même frame.
export interface FrameSummary {
  key: string;
  id: string;
  name: string;
  frame: { w: number; h: number };
  status: FrameStatus;
  changes: number; // groupes (cf. #71) ; 0 si unchanged ou initial
}

// Changes for a single node
export interface NodeDelta {
  nodeId: string;
  nodeName: string;
  nodeType: string;
  prevNodeId?: string; // id Figma dans la version précédente, s'il a changé (couper-coller)
  changes: PropertyChange[];
  // Contexte layout (recopié du snapshot v2) — pour la significativité géométrie dérivée
  layoutSizingHorizontal?: 'FIXED' | 'HUG' | 'FILL';
  layoutSizingVertical?: 'FIXED' | 'HUG' | 'FILL';
  layoutPositioning?: 'AUTO' | 'ABSOLUTE';
  // Parent en auto-layout (layoutMode ≠ NONE) : seul critère fiable d'une position recalculée
  // par Figma — layoutSizing*/layoutPositioning sont renseignés pour TOUS les nœuds. undefined = inconnu.
  inAutoLayout?: boolean;
  bbox?: { x: number; y: number; w: number; h: number }; // bbox relative à la root — cf. geometry.service
  // Modifiés seulement : les mêmes cadres dans la version précédente (vignette et encadré « avant »).
  // Absents si le calque vient d'une autre frame, ou capture antérieure à ce champ.
  beforeBbox?: { x: number; y: number; w: number; h: number };
  beforeInstanceBbox?: { x: number; y: number; w: number; h: number };
  significance?: 'notable' | 'minor'; // stampé à la capture (cascade auto-layout résolue) — cf. significance.service
  // Regroupement des nœuds internes d'icônes/composants : `instanceRoot` = id de l'INSTANCE
  // la plus haute qui contient ce nœud (les enfants d'une icône se replient en 1 seul élément).
  // `instanceBbox` = bbox de cette instance (la boîte UNIQUE du groupe). Absents hors instance.
  instanceRoot?: string;
  instanceName?: string;
  instanceBbox?: { x: number; y: number; w: number; h: number };
  // Page-centric : viewport = enfant de premier niveau de la page contenant ce nœud.
  // C'est le repère géométrique — `bbox` lui est relative (et non à la racine).
  viewport?: string;
}

// The complete diff output — stored in analysis_json and sent to OpenAI
export interface DeltaJSON {
  modified: NodeDelta[];
  added: NodeDelta[];
  removed: NodeDelta[];
  totalChanges: number;
  metadata: {
    v1CapturedAt: string;
    v2CapturedAt: string;
    epsilon: number;
    processingTimeMs: number;
  };
  frame?: { w: number; h: number }; // dims de la root du snapshot courant — cf. geometry.service
  // Page-centric : un cadre navigable par viewport modifié. `changes` compte les GROUPES
  // au sens du regroupement d'icônes (clé = instanceRoot ?? nodeId), pas les nœuds bruts.
  viewports?: Array<{ id: string; key: string; name: string; frame: { w: number; h: number }; changes: number }>;
  // Page-centric : résumé de CHAQUE frame suivie à cette version (y compris la v1) — c'est
  // lui qui permet l'historique d'une frame (cf. frames.service).
  frames?: FrameSummary[];
  // Page-centric : frames entrées/sorties du PÉRIMÈTRE de suivi entre deux checkpoints.
  // JAMAIS confondues avec added/removed — le design n'a pas changé, le périmètre si.
  scopeIn?:  Array<{ id: string; name: string }>;
  scopeOut?: Array<{ id: string; key?: string; name: string; deleted?: true }>; // key = dg_id || id (absente avant 2026-12-10) ; deleted : plus sur la page
  restoredFrom?: number; // itération créée par une restauration : numéro de l'itération restaurée
}
