import type { Event, Uri } from 'vscode';

// Subset of the built-in vscode.git API v1 used by GitTree.
export const enum Status {
  IndexAdded = 1,
  IndexDeleted = 2,
  Deleted = 6,
  Untracked = 7,
  IntentToAdd = 9
}

export interface Change {
  readonly uri: Uri;
  readonly originalUri: Uri;
  readonly renameUri?: Uri;
  readonly status: number;
}

export interface Head {
  readonly name?: string;
  readonly commit?: string;
  readonly upstream?: { remote: string; name: string };
  readonly ahead?: number;
  readonly behind?: number;
}

export interface Remote {
  readonly name: string;
  readonly fetchUrl?: string;
  readonly pushUrl?: string;
  readonly isReadOnly: boolean;
}

export interface Repository {
  readonly rootUri: Uri;
  readonly state: {
    readonly HEAD?: Head;
    readonly remotes: Remote[];
    readonly indexChanges: Change[];
    readonly workingTreeChanges: Change[];
    readonly untrackedChanges: Change[];
    readonly mergeChanges: Change[];
    readonly onDidChange: Event<void>;
  };
  add(paths: string[]): Promise<void>;
  revert(paths: string[]): Promise<void>;
  diff(cached: boolean): Promise<string>;
  commit(message: string, options: { all: false; postCommitCommand: null }): Promise<void>;
  getConfig(key: string): Promise<string>;
  setConfig(key: string, value: string): Promise<string>;
  getBranches(query: { remote: false }): Promise<{ name?: string }[]>;
  checkout(branch: string): Promise<void>;
  createBranch(name: string, checkout: boolean): Promise<void>;
  status(): Promise<void>;
  fetch(options: { all: boolean }): Promise<void>;
  pull(): Promise<void>;
  push(remote: string, refspec: string, setUpstream?: boolean): Promise<void>;
  addRemote(name: string, url: string): Promise<void>;
}

export interface GitApi {
  readonly repositories: Repository[];
  readonly state: 'uninitialized' | 'initialized';
  readonly onDidChangeState: Event<string>;
  readonly onDidOpenRepository: Event<Repository>;
  readonly onDidCloseRepository: Event<Repository>;
  readonly git?: { path?: string };
  getRepositoryRoot(uri: Uri): Promise<Uri | null>;
  init(uri: Uri): Promise<Repository | null>;
  openRepository(uri: Uri): Promise<Repository | null>;
  toGitUri(uri: Uri, ref: string): Uri;
}

export interface GitExtension {
  readonly enabled: boolean;
  readonly onDidChangeEnablement: Event<boolean>;
  getAPI(version: 1): GitApi;
}
