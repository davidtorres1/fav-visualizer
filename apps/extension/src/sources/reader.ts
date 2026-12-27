import type { ReadOnlySourceKind, SourceSyncBatch } from '@fav/shared';

/** `new` stops at what was read before. `full` reads the whole list, which is what finds removals. */
export type RunMode = 'new' | 'full';

export type BatchOf<Kind extends ReadOnlySourceKind> = Extract<SourceSyncBatch, { kind: Kind }>;

export interface RunOptions<Kind extends ReadOnlySourceKind> {
  mode: RunMode;
  /** Resolves once the batch can't be lost anymore. */
  send: (sourceBatch: BatchOf<Kind>) => Promise<void>;
  /** With how many items were read until now. */
  onProgress: (itemCount: number) => Promise<void>;
  signal: AbortSignal;
}

export interface RunResult {
  /** Whether it read everything it was meant to. */
  complete: boolean;
  items: number;
  /** For the user: why it isn't complete. */
  reason?: string;
}

/** A source that the extension reads from a site (TD §3.2). */
export interface SourceReader<Kind extends ReadOnlySourceKind> {
  kind: Kind;
  /** What the user has to allow first. */
  hostPermissions: string[];
  /** Rejects only when something unexpected breaks. */
  run(runOptions: RunOptions<Kind>): Promise<RunResult>;
  /** Removes what a run left behind when Chrome stopped the worker. */
  cleanUp(): Promise<void>;
  /** Called once the server has a batch. */
  noteUploaded(sourceBatch: BatchOf<Kind>): Promise<void>;
  /** For when the browser is disconnected: nothing counts as uploaded anymore. */
  forgetUploads(): Promise<void>;
}
