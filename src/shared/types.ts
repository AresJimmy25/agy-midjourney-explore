export type ColorFamily =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'cyan'
  | 'blue'
  | 'purple'
  | 'pink'
  | 'neutral';

export type AspectCategory = 'portrait' | 'landscape' | 'square' | 'ultrawide';
export type StudioTab = 'explore' | 'create' | 'moodboards';

export interface PaletteSwatch {
  hex: string;
  rgb: [number, number, number];
  ratio: number;
  family: ColorFamily;
}

export interface MjParams {
  sref: string[];
  profile: string[];
  ar?: string;
  version?: string;
  niji?: string;
  stylize?: string;
  chaos?: string;
  weird?: string;
  quality?: string;
  seed?: string;
  style?: string;
  raw?: boolean;
  tile?: boolean;
  draft?: boolean;
  thinking?: boolean;
  speed?: 'fast' | 'relax' | 'turbo';
  sw?: string;
  iw?: string;
  ow?: string;
  cw?: string;
  oref: string[];
  cref: string[];
  no?: string;
  other: Array<{ flag: string; value: string }>;
}

export interface MidjourneyItem {
  id: string;
  jobId?: string;
  imageIndex?: number;
  title: string;
  prompt: string;
  cleanPrompt: string;
  params: MjParams;
  author?: string;
  sourceUrl?: string;
  sourceTab?: string;
  imageUrl?: string;
  imagePath?: string;
  thumbPath?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  aspectRatio?: number;
  aspectCategory?: AspectCategory;
  palette: PaletteSwatch[];
  colorFamilies: ColorFamily[];
  collectionId?: string;
  tags: string[];
  notes: string;
  starred: boolean;
  capturedAt: string;
  updatedAt: string;
}

export interface Collection {
  id: string;
  name: string;
  color?: string;
  createdAt: string;
}

export interface Moodboard {
  id: string;
  name: string;
  description: string;
  /** Official Midjourney personalization/moodboard code used with --p <code> */
  mjCode?: string;
  sourceUrl?: string;
  source: 'local' | 'web_synced';
  itemIds: string[];
  palette: PaletteSwatch[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ImagineRefSlot {
  id: string;
  kind: 'image' | 'sref' | 'oref' | 'cref';
  /** CDN URL, --sref numeric code, or local item reference */
  value: string;
  itemId?: string;
  label?: string;
  /** True when backed by a local file that Chrome should attach via file-drop/paste */
  isLocalUpload?: boolean;
}

export interface ImagineDraftParams {
  prompt: string;
  ar: string;
  version: string; // '9' | '8.2' | '8.1' | '8' | '7' | 'niji7' | 'niji6' | '6.1' | '6' | '5.2' | custom
  raw: boolean;
  thinking: boolean;
  personalizeGlobal: boolean;
  stealth: boolean;
  stylize: number; // 0..1000
  weird: number; // 0..3000
  chaos: number; // 0..100
  sw?: number; // 0..1000
  iw?: number; // 0..3
  ow?: number; // 0..1000
  cw?: number; // 0..100
  quality?: string; // '' | '0.5' | '1' | '2'
  speed?: '' | 'fast' | 'relax' | 'turbo';
  draft: boolean;
  tile: boolean;
  videoMode?: '' | 'low' | 'high';
  seed?: string;
  no?: string;
  repeat?: number;
  moodboardIds: string[];
  personalizeCodes: string[];
  refs: ImagineRefSlot[];
}

export type JobActionKind =
  | 'upscale_4k'
  | 'upscale_subtle'
  | 'upscale_creative'
  | 'vary_subtle'
  | 'vary_strong'
  | 'rerun'
  | 'zoom_1_5'
  | 'zoom_2'
  | 'pan_left'
  | 'pan_right'
  | 'pan_up'
  | 'pan_down'
  | 'animate_low'
  | 'animate_high';

export type BridgeCommandType =
  | 'SYNC_EXPLORE_FEED'
  | 'SYNC_MY_CREATIONS'
  | 'SYNC_WEB_MOODBOARDS'
  | 'SYNC_WEB_WORKSPACE'
  | 'RUN_IMAGINE'
  | 'RUN_JOB_ACTION';

export interface BridgeCommand {
  id: string;
  type: BridgeCommandType;
  payload: Record<string, unknown>;
  status: 'pending' | 'running' | 'completed' | 'needs_login' | 'failed';
  message?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WebExploreFeedItem {
  jobId: string;
  imageIndex: number;
  title: string;
  prompt: string;
  cleanPrompt: string;
  params: MjParams;
  author?: string;
  sourceUrl: string;
  imageUrl: string;
  thumbDataUrl?: string;
  width?: number;
  height?: number;
  tab: string;
  savedItemId?: string;
}

export interface WebAccountSnapshot {
  username?: string;
  plan?: string;
  fastTimeRemaining?: string;
  availableModels: string[];
  defaultVersion?: string;
  syncedAt?: string;
}

export type GenerationStatus =
  | 'queued'
  | 'dispatched'
  | 'running'
  | 'completed'
  | 'needs_login'
  | 'failed';

export interface GenerationJob {
  id: string;
  prompt: string;
  composedCommand: string;
  draft: ImagineDraftParams;
  moodboardNames: string[];
  status: GenerationStatus;
  statusMessage?: string;
  progress?: number;
  mjJobId?: string;
  resultItemIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ChromeLiveState {
  connected: boolean;
  hasMidjourneyTab: boolean;
  activeUrl?: string;
  lastHeartbeatAt?: string;
}

export interface LibraryFilters {
  query?: string;
  collectionId?: string;
  tag?: string;
  colorFamily?: ColorFamily | '';
  aspectCategory?: AspectCategory | '';
  hasSref?: boolean;
  sref?: string;
  starredOnly?: boolean;
  sortBy?: 'newest' | 'oldest' | 'title';
}

export interface LibraryStats {
  total: number;
  starred: number;
  withSref: number;
  collections: number;
  moodboards: number;
  generations: number;
  byColorFamily: Record<ColorFamily, number>;
}

export interface BridgeStatus {
  running: boolean;
  role: 'leader' | 'follower' | 'stopped';
  host: string;
  port: number;
  token: string;
  extensionDir: string;
  revision: number;
  chrome: ChromeLiveState;
  error?: string;
}

export interface WorkspaceExportTarget {
  workspaceRoot: string;
  videoStyleDir?: string;
  categories: string[];
}

export interface BootstrapPayload {
  revision: number;
  items: MidjourneyItem[];
  collections: Collection[];
  moodboards: Moodboard[];
  generations: GenerationJob[];
  webFeed: WebExploreFeedItem[];
  webFeedTab: string;
  webFeedSyncedAt?: string;
  webAccount: WebAccountSnapshot;
  recentCommands: BridgeCommand[];
  allTags: string[];
  stats: LibraryStats;
  bridge: BridgeStatus;
  workspace: WorkspaceExportTarget | null;
  initialTab?: StudioTab;
  initialFilter?: Partial<LibraryFilters>;
  initialSelectedId?: string;
  initialMoodboardId?: string;
  prefillPrompt?: string;
}

export interface CaptureItemInput {
  jobId?: string;
  imageIndex?: number;
  title?: string;
  prompt?: string;
  author?: string;
  sourceUrl?: string;
  sourceTab?: string;
  imageUrl?: string;
  imageDataUrl?: string;
  thumbDataUrl?: string;
  width?: number;
  height?: number;
  palette?: PaletteSwatch[];
  collectionId?: string;
  moodboardId?: string;
  tags?: string[];
  notes?: string;
  starred?: boolean;
}

export interface ExportResult {
  itemId: string;
  imageOutPath?: string;
  metaOutPath?: string;
  targetDir: string;
  skipped?: boolean;
  reason?: string;
}
