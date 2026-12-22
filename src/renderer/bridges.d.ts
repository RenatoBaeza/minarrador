// The surface each bridge module installs on `window`, typed once for both sides.
//
// A bridge implements one of these over Tauri commands and a page calls it, so
// the two can never disagree about a method's name or what it returns.

import type {
  AutoOffState,
  DictateIndicatorState,
  Dictation,
  DiskChoice,
  DiskEntry,
  DiskProgress,
  Health,
  LibraryActivity,
  LibraryList,
  LiveLine,
  MeetingDetail,
  MicTestUpdate,
  Outcome,
  Settings,
  SettingsState,
  Snippet,
  SyncKind,
  Todo,
} from '../shared/types';

/** Names for the two sides of a two-channel recording. */
export interface SpeakerNames {
  readonly mic: string;
  readonly system: string;
}

export interface DictateIndicatorBridge {
  onState(fn: (payload: Partial<DictateIndicatorState>) => void): void;
}

export interface DictationsBridge {
  list(): Promise<Dictation[]>;
  /** The list after the change, or null when the id was gone. */
  update(id: string, text: string): Promise<Dictation[] | null>;
  remove(id: string): Promise<Dictation[] | null>;
  copy(text: string): void;
  close(): void;
  onChanged(fn: () => void): void;
}

/** Things the library window may ask the shell to open. */
export type OpenTarget = 'folder' | 'pdf' | 'notes' | 'transcript' | 'audio';

/** The sidebar features main may open the library window onto. */
export type LibrarySection = 'reader' | 'quickcopy' | 'disk' | 'todos' | 'autooff' | 'settings';

export interface LibraryBridge {
  speakers: SpeakerNames;
  list(query: string): Promise<LibraryList>;
  read(id: string): Promise<MeetingDetail | null>;
  open(id: string, target: OpenTarget): Promise<boolean>;
  openNotesFolder(): Promise<boolean>;
  copy(text: string): void;
  record(on: boolean): Promise<boolean>;
  /** Pauses or resumes the recording; false when there was none to change. */
  pause(paused: boolean): Promise<boolean>;
  /** Stops the recording after a native confirmation; `ok` false when declined. */
  stop(): Promise<Outcome>;
  reprocess(id: string): Promise<Outcome>;
  rename(id: string, title: string): Promise<Outcome>;
  delete(id: string): Promise<Outcome>;
  audioUrl(id: string): string;
  health(): Promise<Health | null>;
  onHealth(fn: (health: Health) => void): void;
  onChanged(fn: () => void): void;
  onProgress(fn: (activity: Partial<LibraryActivity>) => void): void;
  /** One caption of the live preview, as it is produced. */
  onLiveLine(fn: (line: LiveLine) => void): void;
  onShow(fn: (section: LibrarySection) => void): void;
  /** Something arrived from the account and was written to disk. */
  onSynced(fn: (kind: SyncKind) => void): void;
  minimize(): void;
  close(): void;

  quickCopy: {
    list(): Promise<Snippet[]>;
    save(items: Snippet[]): Promise<Snippet[]>;
  };

  todos: {
    list(): Promise<Todo[]>;
    save(items: Todo[]): Promise<Todo[]>;
  };

  disk: {
    choose(): Promise<DiskChoice>;
    cancel(): Promise<boolean>;
    list(id: number): Promise<DiskEntry[] | null>;
    reveal(id: number): Promise<boolean>;
    trash(id: number): Promise<Outcome>;
    onProgress(fn: (p: Partial<DiskProgress>) => void): void;
  };

  autoOff: {
    get(): Promise<AutoOffState>;
    /** Starts the shutdown timer, replacing one already running. */
    start(minutes: number): Promise<Outcome>;
    cancel(): Promise<AutoOffState>;
    onChanged(fn: (state: AutoOffState) => void): void;
  };

  settings: {
    get(): Promise<SettingsState>;
    set(values: Partial<Settings>): Promise<SettingsState>;
    chooseNotesFolder(): Promise<SettingsState>;
    openOllama(): Promise<SettingsState>;
    pullModel(name: string): Promise<Outcome>;
    installWhisper(model: string): Promise<Outcome>;
    cancelSetup(): Promise<SettingsState>;
    testMicStart(): Promise<Outcome>;
    testMicStop(): Promise<SettingsState>;
    onMicTest(fn: (payload: Partial<MicTestUpdate>) => void): void;
    openDictations(): void;
    openLog(): Promise<boolean>;
    copyDiagnostics(): Promise<boolean>;
    restartCapture(): Promise<boolean>;
    onChanged(fn: () => void): void;
  };

  sync: {
    /** Opens Google's consent page in the browser; resolves once it answers. */
    signIn(): Promise<Outcome>;
    /** Cancels a sign-in in progress, or signs out. Local files are kept. */
    signOut(): Promise<SettingsState>;
    now(): Promise<Outcome>;
  };
}

/** The slice of `window.__TAURI__` (withGlobalTauri) the bridges use. */
export interface TauriGlobal {
  core: { invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> };
  event: { listen<T>(event: string, handler: (event: { payload: T }) => void): Promise<() => void> };
  window: { getCurrentWindow(): { startDragging(): Promise<void>; toggleMaximize(): Promise<void> } };
}

declare global {
  // Each window's bridge installs exactly one of these; a page reaches its own
  // through `window.<name>`, never as a bare global.
  interface Window {
    __TAURI__: TauriGlobal;
    dictateIndicator: DictateIndicatorBridge;
    dictations: DictationsBridge;
    library: LibraryBridge;
  }
}
