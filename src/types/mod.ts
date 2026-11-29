import type { AppLanguage, LocalizedTextMap } from '@/src/i18n/types';
import type { CanonicalContentType } from '@/src/core/api/woaModApiSpec';
import type { ModContentDatabase, SpawnLocationConditions, SpawnVec3 } from './content';
export * from './content';

export type ModCategory =
  | 'Items'
  | 'Weapons'
  | 'Biomes'
  | 'Entities'
  | 'Blocks'
  | 'Quests'
  | 'Audio'
  | 'UI';

export type AssetModCategory =
  | 'items'
  | 'weapons'
  | 'armor'
  | 'tools'
  | 'consumables'
  | 'resources'
  | 'characters'
  | 'npcs'
  | 'animals'
  | 'creatures'
  | 'monsters'
  | 'buildings'
  | 'structures'
  | 'decorations'
  | 'blocks';

export const ASSET_MOD_CATEGORIES: AssetModCategory[] = [
  'items',
  'weapons',
  'armor',
  'tools',
  'consumables',
  'resources',
  'characters',
  'npcs',
  'animals',
  'creatures',
  'monsters',
  'buildings',
  'structures',
  'decorations',
  'blocks',
];

export type TargetPlatform = 'universal' | 'windows' | 'android';

export type ModNodeType =
  | 'folder'
  | 'manifest'
  | 'asset-3d'
  | 'texture'
  | 'script'
  | 'data'
  | 'audio'
  | 'doc';

export type AssetPresetKind =
  | 'relic-sword'
  | 'crystal-obelisk'
  | 'frontier-crate'
  | 'clockwork-sentinel'
  | 'beacon-pedestal';

export type PivotMode = 'bottom-center' | 'center';
export type CollisionShape = 'none' | 'box' | 'sphere' | 'capsule';
export type LightingPreset = 'studio' | 'daylight' | 'forge' | 'night';
export type MaterialPreviewMode = 'pbr' | 'unlit' | 'clay' | 'normals' | 'wireframe';

export interface AssetCollisionConfig {
  shape: CollisionShape;
  scale: number;
  offsetY: number;
}

export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface AssetTransform {
  position: Vec3Tuple;
  rotation: Vec3Tuple; // degrees in UI, converted to radians in Three.js
  scale: Vec3Tuple;
}

export interface AssetMaterialConfig {
  color: string;
  accentColor: string;
  roughness: number;
  metalness: number;
  emissiveIntensity: number;
  wireframe: boolean;
}

export interface ModelDimensions {
  width: number;
  height: number;
  depth: number;
}

export interface ExtractedMaterialInfo {
  name: string;
  type: string;
  color: string;
  roughness?: number;
  metalness?: number;
  hasTexture: boolean;
}

export type SceneStructureOp =
  | {
      kind: 'duplicate';
      newId: string;
      sourceId: string;
      name: string;
      isInstance?: boolean;
    }
  | {
      kind: 'group';
      newId: string;
      name: string;
      childIds: string[];
    }
  | {
      kind: 'ungroup';
      groupId: string;
    }
  | {
      kind: 'delete';
      nodeId: string;
    }
  | {
      kind: 'applyTransform';
      nodeId: string;
      target: 'all' | 'position' | 'rotation' | 'scale';
    }
  | {
      kind: 'centerPivot';
      nodeId: string;
    }
  | {
      kind: 'resetPivot';
      nodeId: string;
    }
  | {
      kind: 'makeUnique';
      nodeId: string;
    }
  | {
      kind: 'pasteJson';
      newId: string;
      objectJson: Record<string, unknown>;
    };

export interface SceneNodeSnapshot {
  id: string;
  name: string;
  type: 'Group' | 'Mesh' | 'Object3D';
  parentId: string | null;
  orderIndex: number;
  visible: boolean;
  locked: boolean;
  collection?: string;
  transform: AssetTransform;
  materialOverride?: {
    name?: string;
    color?: string;
    roughness?: number;
    metalness?: number;
    emissive?: string;
    emissiveIntensity?: number;
    wireframe?: boolean;
    opacity?: number;
    transparent?: boolean;
    alphaTest?: number;
    doubleSided?: boolean;
    normalScale?: number;
    aoMapIntensity?: number;
    textureAssetId?: string | null;
    textureBlobKey?: string | null;
    textureName?: string | null;
    normalTextureAssetId?: string | null;
    normalTextureBlobKey?: string | null;
    aoTextureAssetId?: string | null;
    aoTextureBlobKey?: string | null;
    uvTiling?: { x: number; y: number };
    uvOffset?: { x: number; y: number };
  };
  clonedFromNodeId?: string;
  isCustomGroup?: boolean;
  childIds?: string[];
}

export interface SceneEditorState {
  revision: number;
  deletedNodeIds: string[];
  nodeSnapshots: Record<string, SceneNodeSnapshot>;
  customGroups: {
    id: string;
    name: string;
    parentId: string | null;
    childIds: string[];
    transform: AssetTransform;
    visible: boolean;
    locked: boolean;
    collection?: string;
  }[];
  duplicatedNodes: {
    id: string;
    sourceNodeId: string;
    parentId: string | null;
    name: string;
    transform: AssetTransform;
    visible: boolean;
    locked: boolean;
    collection?: string;
    isInstance?: boolean;
  }[];
  structureOps?: SceneStructureOp[];
  rootMirror?: { x: boolean; y: boolean; z: boolean };
}

export interface SceneHierarchyNode {
  id: string;
  name: string;
  type: 'Group' | 'Mesh' | 'Object3D';
  visible: boolean;
  locked?: boolean;
  collection?: string;
  hasTexture?: boolean;
  materialName?: string;
  isSharedGeometry?: boolean;
  isSharedMaterial?: boolean;
  triangleCount: number;
  children: SceneHierarchyNode[];
}

export interface ModAsset {
  id: string;
  name: string;
  path: string;
  type: '3d-model' | 'texture' | 'audio' | 'data';
  contentType?: CanonicalContentType;
  modCategory?: AssetModCategory;
  supportedContentReferences?: CanonicalContentType[];
  preset?: AssetPresetKind;
  blobKey?: string;
  mimeType?: string;
  originalFileName?: string;
  isImported?: boolean;
  format: string;
  sizeBytes: number;
  triangleEstimate: number;
  dimensions?: ModelDimensions;
  resolution?: { width: number; height: number };
  durationSeconds?: number;
  extractedMaterials?: ExtractedMaterialInfo[];
  materials?: string[];
  textures?: string[];
  animations?: string[];
  pivotMode?: PivotMode;
  collision?: AssetCollisionConfig;
  transform: AssetTransform;
  material: AssetMaterialConfig;
  lod?: {
    levels: number;
    distances?: number[];
  };
  physics?: {
    enabled: boolean;
    mass?: number;
    static?: boolean;
  };
  locked?: boolean;
  hidden?: boolean;
  collection?: string;
  sceneState?: SceneEditorState;
  sha256?: string;
  dependencies?: string[];
  extensions?: Record<string, unknown>;
  metadata: Record<string, string | number | boolean>;
  createdAt: string;
  updatedAt?: string;
}

export interface ModFileNode {
  id: string;
  name: string;
  path: string;
  parentPath: string | null;
  type: ModNodeType;
  content?: string;
  assetId?: string;
  updatedAt: string;
}

export type ModTemplateId =
  | 'blank'
  | 'weapon-pack'
  | 'quest-npc'
  | 'building-dungeon'
  | 'biome-creature'
  | 'character-mod'
  | 'npc-mod'
  | 'quest-mod'
  | 'item-mod'
  | 'audio-mod'
  | 'complete-mod';

export interface ModLoadOrderConfig {
  priority: number; // 0..1000, higher loads later (overrides earlier)
  loadAfter: string[];
  loadBefore: string[];
}

export interface GameVersionRangeSpec {
  min: string;
  max: string;
  maxExclusive: string;
  expression: string;
  display: string;
}

export interface ModCapabilityCompatibilitySummary {
  compatible: boolean;
  gameVersionCompatible: boolean;
  modApiCompatible: boolean;
  capabilitiesCompatible: boolean;
  requiredCapabilities: string[];
  missingCapabilities: string[];
  unsupportedCapabilitiesForGameVersion: string[];
  reasons: string[];
}

export interface ModCompatibilityInfo {
  modApiSchema: string;
  modApiVersion: number;
  minModApiVersion?: number;
  maximumSupportedModApiVersion?: number;
  packageFormatVersion: number;
  schemaVersion?: number;
  compatiblePackageFormats: number[];
  gameVersion?: string;
  currentGameVersion?: string;
  minSupportedGameVersion?: string;
  supportedGameVersion: string;
  targetGameVersion?: string;
  minGameVersion: string;
  maxGameVersion?: string;
  minimumGameVersion?: string;
  maximumGameVersion?: string;
  maxGameVersionExclusive?: string;
  compatibilityRange?: GameVersionRangeSpec;
  requiredCapabilities?: string[];
  capabilityCompatibility?: ModCapabilityCompatibilitySummary;
  gameVersionSource?: string;
  builtAt?: string;
  executionModel: 'data-driven';
  requiresNativeCode: boolean;
  backwardCompatible: boolean;
  targetPlatforms: TargetPlatform[];
}

export interface ModChangelogEntry {
  id: string;
  version: string;
  date: string;
  summary: string;
}

export interface ModDependency {
  modId: string;
  versionRange: string;
  optional?: boolean;
}

export interface ModHubMetadata {
  tags?: string[];
  license?: string;
  homepage?: string;
  iconAssetPath?: string;
  screenshotAssetPaths?: string[];
  shortSummary?: string;
  releaseChannel?: 'alpha' | 'beta' | 'stable';
}

export interface ModManifest {
  modId: string;
  name: string;
  version: string;
  author: string;
  description: string;
  translations?: {
    name?: LocalizedTextMap;
    description?: LocalizedTextMap;
  };
  supportedGameVersion: string;
  targetGameVersion?: string;
  gameVersion?: string;
  minGameVersion?: string;
  maxGameVersion?: string;
  minimumGameVersion?: string;
  maximumGameVersion?: string;
  minSupportedGameVersion?: string;
  schemaVersion?: number;
  modApiVersion?: number;
  minModApiVersion?: number;
  requiredCapabilities?: string[];
  packageFormatVersion?: number;
  categories: ModCategory[];
  entryPoint: string;
  targetPlatforms: TargetPlatform[];
  dependencies?: ModDependency[];
  loadOrder?: ModLoadOrderConfig;
  changelog?: ModChangelogEntry[];
  templateId?: ModTemplateId;
  hubMetadata?: ModHubMetadata;
  stripDevDebugOnExport?: boolean;
  extensions?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface ModProject {
  id: string; // matches manifest.modId
  manifest: ModManifest;
  files: ModFileNode[];
  assets: ModAsset[];
  contents?: ModContentDatabase;
  activeAssetId: string | null;
  lastOpenedAt: string;
}

export interface CreateModInput {
  modId: string;
  name: string;
  nameAr?: string;
  version: string;
  author: string;
  description: string;
  descriptionAr?: string;
  supportedGameVersion: string;
  minGameVersion?: string;
  maxGameVersion?: string;
  modApiVersion?: number;
  minModApiVersion?: number;
  requiredCapabilities?: string[];
  categories: ModCategory[];
  targetPlatforms?: TargetPlatform[];
  templateId?: ModTemplateId;
}

export type LogLevel = 'info' | 'warn' | 'error' | 'success';

export interface ConsoleEntry {
  id: string;
  timestamp: string;
  level: LogLevel;
  source: string;
  message: string;
}

export type ValidationSeverity = 'error' | 'warning' | 'info';

export type ValidationCategory =
  | 'manifest'
  | 'identifiers'
  | 'assets'
  | 'models'
  | 'textures'
  | 'audio'
  | 'data'
  | 'dependencies'
  | 'properties'
  | 'security'
  | 'world'
  | 'logic'
  | 'prefabs';

export interface ValidationIssue {
  id: string;
  severity: ValidationSeverity;
  code: string;
  category: ValidationCategory;
  file: string;
  object: string;
  property: string;
  problem: string;
  suggestion: string;
  targetType?: 'manifest' | 'file' | 'asset' | 'content' | 'sdk';
  targetRef?: string; // file path, asset id, `${contentKind}:${uid}`, or `${sdkKind}:${uid}`
}

export interface ModValidationReport {
  id: string;
  modId: string;
  version: string;
  targetPlatform: TargetPlatform;
  timestamp: string;
  durationMs: number;
  errorCount: number;
  warningCount: number;
  infoCount?: number;
  canExport: boolean;
  requiresConfirmation: boolean;
  issues: ValidationIssue[];
  checkedFiles: number;
  checkedAssets: number;
  checkedObjects: number;
  currentGameVersion?: string;
  minSupportedGameVersion?: string;
  targetGameVersion?: string;
  compatibilityRangeDisplay?: string;
  compatibilityRangeExpression?: string;
  modApiVersion?: number;
  compatibility?: ModCapabilityCompatibilitySummary;
  modCreatorVersion?: string;
  contentSchemaVersion?: number;
  gameVersionSource?: string;
  builtAt?: string;
}

export interface BuildDiagnostic {
  level: 'error' | 'warn' | 'info';
  code: string;
  path?: string;
  message: string;
  object?: string;
  property?: string;
  suggestion?: string;
}

export interface BuildPipelineStep {
  step: number;
  label: string;
  status: 'passed' | 'warning' | 'failed' | 'skipped';
  detail: string;
}

export interface PrunedBuildFile {
  path: string;
  reason: 'dev-only' | 'unused-asset' | 'unsupported-format';
}

export interface WoamodSpawnDiagnosticRule {
  spawnId: string;
  ruleSource: 'content_spawn_config' | 'entity_inline' | 'spawn_definition';
  contentId: string;
  contentType: string;
  contentName?: string;
  enabled: boolean;
  mode: string;
  position: SpawnVec3;
  rotation: SpawnVec3;
  scale: SpawnVec3;
  quantity: number;
  conditionsSummary: string;
  conditions: Partial<SpawnLocationConditions>;
  sourceFiles: string[];
}

export interface WoamodAssetManifestEntry {
  id: string;
  name: string;
  type: '3d-model' | 'texture' | 'audio' | 'data';
  assetType?: 'model3d' | 'texture' | 'audio';
  contentType?: CanonicalContentType | string;
  modCategory?: AssetModCategory;
  supportedContentReferences?: CanonicalContentType[];
  ownerId?: string;
  ownerIds?: string[];
  preset?: AssetPresetKind;
  path: string;
  originalPath?: string;
  originalFileName?: string;
  format: string;
  mimeType: string;
  hash: string; // sha256 hex digest
  sizeBytes: number;
  isImported?: boolean;
  dependencies?: string[];
  dimensions?: ModelDimensions;
  resolution?: { width: number; height: number };
  durationSeconds?: number;
  triangleEstimate?: number;
  materials?: string[];
  textures?: string[];
  animations?: string[];
  pivotMode?: PivotMode;
  collision?: AssetCollisionConfig;
  transform?: AssetTransform;
  material?: AssetMaterialConfig;
  extractedMaterials?: ExtractedMaterialInfo[];
  lod?: {
    levels: number;
    distances?: number[];
  };
  physics?: {
    enabled: boolean;
    mass?: number;
    static?: boolean;
  };
  sceneState?: SceneEditorState;
  locked?: boolean;
  hidden?: boolean;
  collection?: string;
  metadata?: Record<string, string | number | boolean>;
  extensions?: Record<string, unknown>;
  createdAt?: string;
  updatedAt?: string;
}

export interface WoamodAssetManifestFile {
  $schema: 'woa.assets.v1';
  schemaVersion: number;
  modId: string;
  assetCount: number;
  assets: WoamodAssetManifestEntry[];
}

export interface WoamodPackageContentCounts {
  items: number;
  weapons: number;
  armor: number;
  npcs: number;
  monsters: number;
  buildings: number;
  worldObjects: number;
  quests: number;
  recipes: number;
  lootTables: number;
  dialogues: number;
  animations: number;
  audioCues: number;
  materials: number;
  prefabs: number;
  aiBehaviors: number;
  worldMaps: number;
  proceduralRules: number;
  visualLogicGraphs: number;
  events: number;
  activeWorldSpawns: number;
  standaloneSpawns: number;
  customPropertiesCount: number;
}

export interface WoamodPackageAssetCounts {
  total: number;
  models: number;
  textures: number;
  audio: number;
  other: number;
  hasAssetManifest: boolean;
  hashesVerified: number;
  hashMismatches: number;
}

export interface WoamodPackageDiagnostics {
  modId: string;
  modName: string;
  version: string;
  schemaVersion?: number;
  currentGameVersion?: string;
  minSupportedGameVersion?: string;
  supportedGameVersion?: string;
  targetGameVersion?: string;
  minGameVersion?: string;
  maxGameVersion?: string;
  modCreatorVersion?: string;
  modApiVersion?: number;
  gameVersionSource?: string;
  contentCounts: WoamodPackageContentCounts;
  assetCounts: WoamodPackageAssetCounts;
  localizationLocales: string[];
  localizedKeyCount: number;
  leakedOsPaths: string[];
  missingReferences: string[];
  warnings: string[];
  errors: string[];
  valid: boolean;
}

export interface WoamodSpawnArchiveDiagnostics {
  modId: string;
  modName: string;
  totalRules: number;
  spawnsJsonRuleCount: number;
  inlineEntityRuleCount: number;
  standaloneSpawnCount: number;
  rules: WoamodSpawnDiagnosticRule[];
  errors: string[];
  valid: boolean;
  summaryAr: string;
  summaryEn: string;
  packageDiagnostics?: WoamodPackageDiagnostics;
}

export interface BuildReport {
  id: string;
  modName: string;
  modId: string;
  version: string;
  targetPlatform: TargetPlatform;
  success: boolean;
  buildStatus: 'passed' | 'passed_with_warnings' | 'blocked';
  packageFileName: string;
  timestamp: string;
  durationMs: number;
  fileCount: number;
  assetCount: number;
  registeredObjectCount: number;
  excludedAssetCount: number;
  estimatedBundleBytes: number;
  packagedBytes: number;
  dependencies: ModDependency[];
  compatibility?: ModCompatibilityInfo;
  warnings: ValidationIssue[];
  diagnostics: BuildDiagnostic[];
  pipelineSteps: BuildPipelineStep[];
  prunedFiles: PrunedBuildFile[];
  packagedPaths: string[];
  validationReport?: ModValidationReport;
  spawnDiagnostics?: WoamodSpawnArchiveDiagnostics;
  packageDiagnostics?: WoamodPackageDiagnostics;
}

export interface ProjectBackupRecord {
  id: string;
  modId: string;
  modName: string;
  version: string;
  label: string;
  reason: 'manual' | 'auto' | 'pre-build';
  createdAt: string;
  sizeBytes: number;
  project: ModProject;
}

export interface BuildHistoryEntry {
  id: string;
  modId: string;
  modName: string;
  version: string;
  targetPlatform: TargetPlatform;
  buildStatus: BuildReport['buildStatus'];
  packageFileName: string;
  packagedBytes: number;
  assetCount: number;
  registeredObjectCount: number;
  warningCount: number;
  errorCount: number;
  durationMs: number;
  timestamp: string;
}

export interface EditorSettings {
  language: AppLanguage;
  theme: 'dark' | 'light';
  defaultAuthor: string;
  defaultGameVersion: string;
  knownCurrentGameVersion?: string;
  defaultTargetPlatform: TargetPlatform;
  viewportGrid: boolean;
  viewportAxes: boolean;
  showShadows: boolean;
  lowPowerMode: boolean;
  autoSave: boolean;
  autoBackupOnBuild: boolean;
  snapToGrid: boolean;
  gridStep: number;
}
