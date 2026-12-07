import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { basename, relative, sep } from 'node:path';
import * as vscode from 'vscode';
import { Change, GitApi, GitExtension, Repository, Status } from './git';
import { GitHubClient, githubRepositoryLinks, githubTarget, GitHubTarget, repositoryUrl } from './github';
import { pushPublishedBranch } from './githubPush';
import { ChatAction, ChatInstruction, ChatTurn, chatActions, chatInstructions, maxChatInput, parseChatReply } from './chat';
import { OllamaClient } from './ollama';

const viewId = 'gittree.sidebar';
const emptyScheme = 'gittree-empty';
const githubScopes = ['repo', 'user:email', 'read:user'];

type ChangeGroup = 'staged' | 'working' | 'conflicts';
type Message = {
  action: string;
  repo?: string;
  id?: string;
  text?: string;
  title?: string;
  body?: string;
  base?: string;
};
type PullForm = {
  branch: string;
  target: GitHubTarget;
  bases: string[];
  defaultBase: string;
};
type PendingPublish = {
  target: GitHubTarget;
  branch: string;
};
type ChatProposal = {
  id: string;
  instruction: ChatInstruction;
  revision: string;
  stagedDigest?: string;
  detail: string;
};

export function activate(context: vscode.ExtensionContext): void {
  const sidebar = new GitTreeSidebar(context);
  context.subscriptions.push(
    sidebar,
    vscode.window.registerWebviewViewProvider(viewId, sidebar, {
      webviewOptions: { retainContextWhenHidden: true }
    }),
    vscode.workspace.registerTextDocumentContentProvider(emptyScheme, {
      provideTextDocumentContent: () => ''
    })
  );
}

class GitTreeSidebar implements vscode.WebviewViewProvider, vscode.Disposable {
  private view?: vscode.WebviewView;
  private api?: GitApi;
  private selected?: string;
  private busy = false;
  private notice?: { text: string; error?: boolean; link?: string };
  private gitProblem?: string;
  private pullForm?: PullForm;
  private githubAccount?: string | null;
  private accountLookup = 0;
  private chatRepository?: string;
  private chatBackend?: string;
  private chatTurns: ChatTurn[] = [];
  private chatModel?: string;
  private chatRequest?: vscode.CancellationTokenSource;
  private chatProposal?: ChatProposal;
  private readonly files = new Map<string, { change: Change; group: ChangeGroup }>();
  private readonly repositoryListeners = new Map<string, vscode.Disposable>();
  private connection = 0;
  private readonly subscriptions: vscode.Disposable[] = [];
  private gitListeners: vscode.Disposable[] = [];

  constructor(private readonly context: vscode.ExtensionContext) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    const nonce = randomBytes(18).toString('base64');
    const style = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'sidebar.css'));
    const script = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'sidebar.js'));
    view.webview.html = sidebarHtml(view.webview.cspSource, nonce, style, script);

    const messages = view.webview.onDidReceiveMessage((value: unknown) => {
      if (isMessage(value)) void this.handle(value);
    });
    const disposeView = view.onDidDispose(() => {
      messages.dispose();
      disposeView.dispose();
      if (this.view === view) this.view = undefined;
    });

    if (!this.subscriptions.length) {
      this.subscriptions.push(
        vscode.workspace.onDidGrantWorkspaceTrust(() => {
          void this.connectGit();
          void this.refreshGitHubAccount();
        }),
        vscode.authentication.onDidChangeSessions(event => {
          if (event.provider.id === 'github') void this.refreshGitHubAccount();
        }),
        vscode.workspace.onDidChangeWorkspaceFolders(() => this.render()),
        vscode.extensions.onDidChange(() => {
          if (!this.api) void this.connectGit();
        }),
        vscode.workspace.onDidChangeConfiguration(event => {
          if (event.affectsConfiguration('git.enabled') || event.affectsConfiguration('git.path')) {
            void this.connectGit();
          }
          if (event.affectsConfiguration('gittree.ai')) {
            this.resetChat();
            this.render();
          }
        })
      );
      void this.connectGit();
      void this.refreshGitHubAccount();
    }
  }

  dispose(): void {
    this.connection++;
    this.accountLookup++;
    this.chatRequest?.cancel();
    this.disconnectGit();
    this.subscriptions.forEach(subscription => subscription.dispose());
  }

  private disconnectGit(): void {
    this.gitListeners.forEach(listener => listener.dispose());
    this.gitListeners = [];
    this.repositoryListeners.forEach(listener => listener.dispose());
    this.repositoryListeners.clear();
    this.api = undefined;
  }

  private async connectGit(): Promise<void> {
    if (!vscode.workspace.isTrusted) {
      this.gitProblem = 'Trust this workspace to use GitTree.';
      this.render();
      return;
    }

    const connection = ++this.connection;
    this.disconnectGit();
    this.gitProblem = undefined;
    try {
      const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
      if (!extension) throw new Error('Enable the built-in Git extension to use GitTree.');
      const git = await extension.activate();
      if (connection !== this.connection) return;
      this.gitListeners.push(git.onDidChangeEnablement(() => void this.connectGit()));
      if (!git.enabled) throw new Error('Enable Git in VS Code settings to use GitTree.');
      try {
        this.api = git.getAPI(1);
      } catch {
        throw new Error('VS Code could not start Git. Check that Git is installed, then reload the window.');
      }
      this.gitListeners.push(
        this.api.onDidChangeState(() => this.render()),
        this.api.onDidOpenRepository(repository => {
          this.watch(repository);
          this.render();
        }),
        this.api.onDidCloseRepository(repository => {
          const id = repository.rootUri.toString();
          this.repositoryListeners.get(id)?.dispose();
          this.repositoryListeners.delete(id);
          this.render();
        })
      );
      this.api.repositories.forEach(repository => this.watch(repository));
    } catch (error) {
      if (connection !== this.connection) return;
      this.gitProblem = errorMessage(error);
    }
    this.render();
  }

  private watch(repository: Repository): void {
    const id = repository.rootUri.toString();
    if (!this.repositoryListeners.has(id)) {
      this.repositoryListeners.set(id, repository.state.onDidChange(() => this.render()));
    }
  }

  private repository(): Repository | undefined {
    const repositories = this.api?.repositories ?? [];
    return repositories.find(repository => repository.rootUri.toString() === this.selected)
      ?? repositories[0];
  }

  private pendingKey(repository: Repository): string {
    return `publish:${repository.rootUri.toString()}`;
  }

  private pending(repository: Repository): PendingPublish | undefined {
    return this.context.workspaceState.get<PendingPublish>(this.pendingKey(repository));
  }

  private render(clearCommit = false): void {
    const repository = this.repository();
    const repo = repository?.rootUri.toString();
    if (this.selected !== repo) {
      this.selected = repo;
      this.pullForm = undefined;
    }
    if (this.chatRepository !== repo) {
      this.chatRepository = repo;
      this.resetChat();
    }

    const state = repository?.state;
    const head = state?.HEAD;
    const pending = repository && this.pending(repository);
    const remote = state?.remotes.find(remote => remote.name === head?.upstream?.remote);
    const gitReady = !!this.api?.git?.path;
    const chatConfig = this.chatConfiguration();
    this.files.clear();

    const list = (changes: readonly Change[], group: ChangeGroup) => changes.map(change => {
      const id = JSON.stringify([group, change.uri.toString()]);
      this.files.set(id, { change, group });
      return {
        id,
        name: basename(change.uri.fsPath),
        path: relative(repository!.rootUri.fsPath, change.uri.fsPath)
      };
    });

    void this.view?.webview.postMessage({
      type: 'state',
      repo,
      repositories: this.api?.repositories.map(item => ({
        id: item.rootUri.toString(),
        label: vscode.workspace.asRelativePath(item.rootUri, true) || basename(item.rootUri.fsPath),
        path: item.rootUri.fsPath
      })) ?? [],
      gitReady,
      githubAccount: this.githubAccount,
      canSignIn: vscode.workspace.isTrusted,
      chat: {
        turns: this.chatTurns,
        model: this.chatModel,
        local: chatConfig.local,
        preferredModel: chatConfig.model,
        allowed: vscode.workspace.isTrusted,
        sending: !!this.chatRequest,
        proposal: this.chatProposal && {
          id: this.chatProposal.id,
          label: chatActions[this.chatProposal.instruction.action],
          detail: this.chatProposal.detail
        }
      },
      githubRepositories: githubRepositoryLinks(state?.remotes ?? [], head?.upstream?.remote),
      setupText: this.gitProblem ?? (gitReady ? 'Open, clone, or initialize a repository to get started.'
        : this.api?.state === 'initialized' ? 'Install Git and reload VS Code to use GitTree.' : 'Waiting for VS Code Git…'),
      hasFolder: !!vscode.workspace.workspaceFolders?.length,
      branch: head?.name ?? (head?.commit ? 'Detached HEAD' : 'No commits yet'),
      upstream: head?.upstream && `${head.upstream.remote}/${head.upstream.name}`,
      ahead: head?.ahead,
      behind: head?.behind,
      staged: list(state?.indexChanges ?? [], 'staged'),
      working: list([...new Map([...(state?.workingTreeChanges ?? []), ...(state?.untrackedChanges ?? [])]
        .map(change => [change.uri.toString(), change])).values()], 'working'),
      conflicts: list(state?.mergeChanges ?? [], 'conflicts'),
      canCommit: !!state?.indexChanges.length && !state.mergeChanges.length,
      canBranch: !!head?.commit,
      canFetch: !!state?.remotes.length,
      canPull: !!head?.upstream,
      canPush: !!head?.name && !!head.commit && !!state?.remotes.some(remote => !remote.isReadOnly),
      pushLabel: head?.upstream ? 'Push' : 'Push branch',
      canResume: !!pending && (!state?.remotes.length || state.remotes.some(remote =>
        remote.name === 'origin' && matchesTarget(remote.pushUrl ?? remote.fetchUrl, pending.target))),
      pendingUrl: pending && repositoryUrl(pending.target),
      canPullRequest: !!head?.name && !!head.commit && !!githubTarget(remote?.fetchUrl ?? remote?.pushUrl),
      pullForm: this.pullForm,
      busy: this.busy,
      notice: this.notice,
      clearCommit
    });
  }

  private async handle(message: Message): Promise<void> {
    if (message.action === 'ready') {
      this.render();
      return;
    }
    if (message.action === 'chatCancel') {
      this.chatRequest?.cancel();
      return;
    }
    const chatAction = ['chatSend', 'chatRun', 'chatDismiss', 'chatChooseModel'].includes(message.action);
    if (this.busy || !vscode.workspace.isTrusted
      || (!chatAction && message.action !== 'signIn' && !this.api?.git?.path)) return;

    const repository = this.repository();
    if (message.action === 'select') {
      if (!this.api?.repositories.some(item => item.rootUri.toString() === message.repo)) return;
      this.selected = message.repo;
      this.notice = undefined;
      this.pullForm = undefined;
      this.render();
      return;
    }

    if (message.repo !== repository?.rootUri.toString()) return;
    this.busy = true;
    this.notice = undefined;
    this.render();
    let clearCommit = false;

    try {
      switch (message.action) {
        case 'chatSend':
          await this.askChat(repository, message.text);
          break;
        case 'chatChooseModel':
          await this.chooseChatModel();
          break;
        case 'chatRun':
          clearCommit = await this.runChatProposal(repository, message.id);
          break;
        case 'chatDismiss':
          if (this.chatProposal?.id === message.id) this.chatProposal = undefined;
          break;
        case 'clone':
          await vscode.commands.executeCommand('git.clone');
          break;
        case 'open':
          await this.openRepository();
          break;
        case 'init':
          await this.initializeRepository();
          break;
        case 'publish':
          await this.uploadNewRepository(repository);
          break;
        case 'signIn':
          await this.signIn();
          break;
        default:
          if (!repository) return;
          clearCommit = await this.runRepositoryAction(repository, message);
      }
    } catch (error) {
      if (chatAction) this.addChatTurn({ role: 'assistant', text: errorMessage(error) });
      else this.notice = { text: errorMessage(error), error: true };
    } finally {
      this.busy = false;
      this.render(clearCommit);
    }
  }

  private addChatTurn(turn: ChatTurn): void {
    this.chatTurns.push(turn);
    if (this.chatTurns.length > 12) this.chatTurns.shift();
  }

  private resetChat(): void {
    this.chatBackend = undefined;
    this.chatTurns = [];
    this.chatModel = undefined;
    this.chatProposal = undefined;
    this.chatRequest?.cancel();
  }

  private chatConfiguration() {
    const settings = vscode.workspace.getConfiguration('gittree.ai');
    return {
      local: settings.get<string>('provider', 'ollama') !== 'vscode',
      model: settings.get<string>('ollamaModel', '').trim()
    };
  }

  private async chooseChatModel(): Promise<void> {
    const config = this.chatConfiguration();
    if (!config.local) return;
    const models = await new OllamaClient().listLocalModels();
    const selected = await vscode.window.showQuickPick([
      { label: 'Automatic', model: '', description: config.model ? 'Recommended local model' : 'Selected' },
      ...models.sort((left, right) => left.localeCompare(right)).map(model => ({
        label: model,
        model,
        description: config.model === model ? 'Selected' : undefined
      }))
    ], {
      title: 'Choose Ollama Model',
      placeHolder: 'Switching models starts a new chat.'
    });
    if (!selected || selected.model === config.model) return;

    await vscode.workspace.getConfiguration('gittree.ai').update(
      'ollamaModel', selected.model || undefined, vscode.ConfigurationTarget.Global
    );
    this.resetChat();
  }

  private availableChatActions(repository?: Repository): ChatAction[] {
    if (!this.api?.git?.path) return [];
    if (!repository) return ['publish'];
    const { HEAD: head, remotes, mergeChanges, indexChanges, workingTreeChanges, untrackedChanges } = repository.state;
    const actions: ChatAction[] = [];
    if (workingTreeChanges.length || untrackedChanges.length) actions.push('stage');
    if (indexChanges.length && !mergeChanges.length) actions.push('commit');
    if (head?.commit) actions.push('branch', 'switch');
    if (remotes.length) actions.push('fetch');
    if (head?.upstream) actions.push('pull');
    if (head?.name && head.commit) {
      if (remotes.some(remote => !remote.isReadOnly)) actions.push('push');
      if (!remotes.length && !this.pending(repository)) actions.push('publish');
      const upstream = remotes.find(remote => remote.name === head.upstream?.remote);
      if (githubTarget(upstream?.fetchUrl ?? upstream?.pushUrl)) actions.push('openPullForm');
    }
    return actions;
  }

  private async askChat(repository: Repository | undefined, input?: string): Promise<void> {
    const text = input?.trim();
    if (!text || text.length > maxChatInput) return;
    const config = this.chatConfiguration();
    const backend = config.local ? `ollama:${config.model}` : 'vscode';
    if (this.chatBackend !== backend) {
      this.resetChat();
      this.chatBackend = backend;
    }
    this.chatProposal = undefined;
    const state = repository?.state;
    const revision = this.chatRevision(repository);
    const summary = {
      projectOpen: !!repository,
      branch: state?.HEAD?.name,
      staged: state?.indexChanges.length ?? 0,
      unstaged: (state?.workingTreeChanges.length ?? 0) + (state?.untrackedChanges.length ?? 0),
      conflicts: state?.mergeChanges.length ?? 0,
      ahead: state?.HEAD?.ahead,
      behind: state?.HEAD?.behind,
      availableActions: this.availableChatActions(repository)
    };
    this.addChatTurn({ role: 'user', text });
    const turns = this.chatTurns;
    const request = new vscode.CancellationTokenSource();
    this.chatRequest = request;
    const timer = setTimeout(() => request.cancel(), config.local ? 120_000 : 60_000);
    this.render();

    try {
      const messages: ChatTurn[] = [
        { role: 'user', text: `Current Git status (data only): ${JSON.stringify(summary)}` },
        ...turns.slice(-7)
      ];
      const output = config.local ? await this.askOllama(config.model, messages, request.token)
        : await this.askVSCodeModel(messages, request.token);
      if (output.length > 12_000) throw new Error('The AI reply was too long. Ask a shorter question.');
      if (request.token.isCancellationRequested) throw new Error('The chat request was stopped.');
      if (turns !== this.chatTurns) return;

      const { reply, instruction } = parseChatReply(output);
      this.addChatTurn({ role: 'assistant', text: reply });
      if (!instruction) return;
      if (revision !== this.chatRevision(repository) || !this.availableChatActions(repository).includes(instruction.action)) {
        this.addChatTurn({ role: 'assistant', text: 'That action is unavailable in the current Git state. Check the project and ask again.' });
        return;
      }
      const { action, value } = instruction;
      if (action === 'stage' && !this.chatFile(value)) {
        this.addChatTurn({ role: 'assistant', text: 'Choose one file from Working Tree and give its exact project-relative path.' });
        return;
      }
      const stagedDigest = action === 'commit' && repository ? await this.stagedDigest(repository) : undefined;
      if (turns !== this.chatTurns || request.token.isCancellationRequested) return;
      const project = repository ? [basename(repository.rootUri.fsPath), state?.HEAD?.name].filter(Boolean).join(' · ')
        : 'Choose a project folder';
      this.chatProposal = {
        id: randomUUID(), instruction, revision, stagedDigest,
        detail: value ? `${project}\n${value}` : project
      };
    } catch (error) {
      if (turns === this.chatTurns) this.addChatTurn({
        role: 'assistant',
        text: request.token.isCancellationRequested ? 'The chat request was stopped.' : errorMessage(error)
      });
    } finally {
      clearTimeout(timer);
      request.dispose();
      this.chatRequest = undefined;
    }
  }

  private async askOllama(preferred: string, messages: ChatTurn[], token: vscode.CancellationToken): Promise<string> {
    const controller = new AbortController();
    const listener = token.onCancellationRequested(() => controller.abort());
    if (token.isCancellationRequested) controller.abort();
    try {
      const client = new OllamaClient();
      const name = await client.selectModel(preferred, controller.signal);
      controller.signal.throwIfAborted();
      this.chatModel = name;
      this.render();
      return await client.reply(name, chatInstructions, messages, controller.signal);
    } finally {
      listener.dispose();
    }
  }

  private async askVSCodeModel(messages: ChatTurn[], token: vscode.CancellationToken): Promise<string> {
    const [model] = await vscode.lm.selectChatModels();
    if (token.isCancellationRequested) throw new Error('The chat request was stopped.');
    if (!model) throw new Error('No VS Code AI model is available. Choose Ollama in GitTree’s AI Provider setting or configure a VS Code chat model.');
    this.chatModel = model.name;
    this.render();
    const prompt = [
      vscode.LanguageModelChatMessage.User(chatInstructions),
      ...messages.map(turn => turn.role === 'user'
        ? vscode.LanguageModelChatMessage.User(turn.text)
        : vscode.LanguageModelChatMessage.Assistant(turn.text))
    ];
    const response = await model.sendRequest(prompt, {
      justification: 'Answer GitTree chat and suggest a Git action for you to review.'
    }, token);
    let output = '';
    for await (const fragment of response.text) {
      output += fragment;
      if (output.length > 12_000) throw new Error('The AI reply was too long. Ask a shorter question.');
    }
    return output;
  }

  private chatRevision(repository?: Repository): string {
    if (!repository) return '';
    const { HEAD: head, remotes, indexChanges } = repository.state;
    return JSON.stringify([
      repository.rootUri.toString(), head?.name, head?.commit, head?.upstream,
      remotes.map(remote => [remote.name, remote.fetchUrl, remote.pushUrl, remote.isReadOnly]),
      indexChanges.map(change => [change.uri.toString(), change.status])
    ]);
  }

  private async stagedDigest(repository: Repository): Promise<string> {
    return createHash('sha256').update(await repository.diff(true)).digest('hex');
  }

  private chatFile(path?: string): string | undefined {
    const repository = this.repository();
    if (!path || !repository) return undefined;
    const expected = path.replace(/^\.\//, '');
    for (const [id, { change, group }] of this.files) {
      if (group === 'working' && relative(repository.rootUri.fsPath, change.uri.fsPath).split(sep).join('/') === expected) return id;
    }
    return undefined;
  }

  private async runChatProposal(repository: Repository | undefined, id?: string): Promise<boolean> {
    const proposal = this.chatProposal;
    if (!proposal || proposal.id !== id) return false;
    this.chatProposal = undefined;
    const { action, value } = proposal.instruction;
    await repository?.status();
    if (this.repository()?.rootUri.toString() !== repository?.rootUri.toString()
      || this.chatRevision(repository) !== proposal.revision
      || !this.availableChatActions(repository).includes(action)
      || (proposal.stagedDigest && repository && await this.stagedDigest(repository) !== proposal.stagedDigest)) {
      throw new Error('The project changed after this action was suggested. Ask again to review the current state.');
    }
    if (action === 'publish') {
      await this.uploadNewRepository(repository);
      return false;
    }
    if (!repository) return false;
    if (action === 'stage') {
      const file = this.chatFile(value);
      if (!file) throw new Error('That file is no longer in Working Tree.');
      await this.fileAction(repository, { action, id: file });
      this.notice = { text: 'File staged.' };
      return false;
    }
    const committed = await this.runRepositoryAction(repository, { action, text: value });
    if (action === 'fetch') this.notice = { text: 'Fetched remote updates.' };
    if (action === 'pull') this.notice = { text: 'Pull completed.' };
    return committed;
  }

  private async openRepository(): Promise<void> {
    const [folder] = await vscode.window.showOpenDialog({
      canSelectFiles: false, canSelectFolders: true, openLabel: 'Open Repository'
    }) ?? [];
    if (!folder || !this.api) return;
    const root = await this.api.getRepositoryRoot(folder);
    if (!root) throw new Error('There is no Git repository in the selected folder.');
    const repository = await this.api.openRepository(root);
    if (!repository) throw new Error('VS Code could not open the selected repository.');
    this.selected = repository.rootUri.toString();
    this.pullForm = undefined;
  }

  private async initializeRepository(): Promise<void> {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders?.length || !this.api) return;
    const folder = folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick();
    if (!folder) return;
    if (await this.api.getRepositoryRoot(folder.uri)) {
      throw new Error('This folder already belongs to a Git repository. Use Open Repository.');
    }
    const repository = await this.api.init(folder.uri);
    if (!repository) throw new Error('VS Code could not initialize the repository.');
    this.selected = repository.rootUri.toString();
    this.pullForm = undefined;
    this.notice = { text: 'Repository initialized. Stage files and make your first commit.' };
  }

  private async uploadNewRepository(repository?: Repository): Promise<void> {
    if (!repository) {
      if (vscode.workspace.workspaceFolders?.length) {
        await this.initializeRepository();
      } else {
        await this.openProjectFolder(false);
      }
      return;
    }

    if (this.pending(repository)) return;
    await repository.status();
    const { HEAD: head, remotes } = repository.state;
    if (remotes.length) {
      const action = await vscode.window.showInformationMessage(
        'This repository already has a remote. Use Push for it, or open another folder to upload a new repository.',
        'Open Another Folder'
      );
      if (action === 'Open Another Folder') await this.openProjectFolder(true);
      return;
    }

    if (!head?.name || !head.commit) {
      this.notice = { text: head?.commit
        ? 'Switch to a named branch before uploading this repository.'
        : 'Stage the files you want and select Commit Staged. Then click Upload New Repository again.' };
      return;
    }

    await this.publish(repository);
  }

  private async openProjectFolder(forceNewWindow: boolean): Promise<void> {
    const [folder] = await vscode.window.showOpenDialog({
      canSelectFiles: false, canSelectFolders: true, openLabel: 'Open Project Folder'
    }) ?? [];
    if (folder) await vscode.commands.executeCommand('vscode.openFolder', folder, { forceNewWindow });
  }

  private async runRepositoryAction(repository: Repository, message: Message): Promise<boolean> {
    const head = repository.state.HEAD;
    switch (message.action) {
      case 'refresh':
        await repository.status();
        break;
      case 'stage':
      case 'unstage':
      case 'diff':
        await this.fileAction(repository, message);
        break;
      case 'stageAll': {
        const paths = new Set<string>();
        for (const { change, group } of this.files.values()) {
          if (group === 'working') changePaths(change).forEach(path => paths.add(path));
        }
        if (!paths.size) break;
        await repository.add([...paths]);
        this.notice = { text: 'Working Tree changes staged. Review Staged Changes before committing.' };
        break;
      }
      case 'commit': {
        const text = message.text?.trim();
        if (!text || !repository.state.indexChanges.length || repository.state.mergeChanges.length) break;
        const committed = await this.commit(repository, text);
        if (committed) this.notice = { text: 'Commit created.' };
        return committed;
      }
      case 'switch':
        await this.switchBranch(repository);
        break;
      case 'branch': {
        if (!head?.commit) break;
        const name = await vscode.window.showInputBox({
          title: 'Create and Switch Branch', prompt: 'Branch name', value: message.text, ignoreFocusOut: true,
          validateInput: value => value.trim().startsWith('-') ? 'A branch name cannot start with a hyphen.' : undefined
        });
        if (name?.trim()) {
          await this.confirmHead(repository, head);
          await repository.createBranch(name.trim(), true);
        }
        break;
      }
      case 'fetch':
        if (repository.state.remotes.length) await repository.fetch({ all: true });
        break;
      case 'pull':
        if (head?.upstream) await repository.pull();
        break;
      case 'push':
        await this.push(repository);
        break;
      case 'resume':
        await this.finishPublish(repository);
        break;
      case 'openPullForm':
        this.pullForm = await this.preparePullRequest(repository);
        break;
      case 'closePullForm':
        this.pullForm = undefined;
        break;
      case 'createPull':
        await this.createPullRequest(repository, message);
        break;
    }
    return false;
  }

  private async fileAction(repository: Repository, message: Message): Promise<void> {
    const entry = message.id && this.files.get(message.id);
    if (!entry || !this.api) return;
    const { change, group } = entry;

    if (message.action === 'stage' && group === 'working') {
      await repository.add(changePaths(change));
    } else if (message.action === 'unstage' && group === 'staged') {
      await repository.revert(changePaths(change));
    } else if (message.action === 'diff') {
      if (group === 'conflicts') {
        await vscode.commands.executeCommand('git.openChange', change.uri);
        return;
      }

      const staged = group === 'staged';
      const status = change.status;
      const empty = change.uri.with({ scheme: emptyScheme });
      const left = status === Status.IndexAdded || status === Status.Untracked || status === Status.IntentToAdd
        ? empty : this.api.toGitUri(change.originalUri, staged ? 'HEAD' : '');
      const right = status === Status.IndexDeleted || status === Status.Deleted
        ? empty : staged ? this.api.toGitUri(change.uri, '') : change.uri;
      await vscode.commands.executeCommand('vscode.diff', left, right,
        `${basename(change.uri.fsPath)} (${staged ? 'Staged' : 'Working Tree'})`);
    }
  }

  private async commit(repository: Repository, message: string): Promise<boolean> {
    const options = { all: false, postCommitCommand: null } as const;
    try {
      await repository.commit(message, options);
    } catch (error) {
      if (!['NoUserNameConfigured', 'NoUserEmailConfigured'].includes(gitErrorCode(error) ?? '')) throw error;

      const identity = [
        { key: 'user.name', title: 'Commit Author Name' },
        { key: 'user.email', title: 'Commit Author Email' }
      ];
      const changes: { key: string; value: string }[] = [];
      for (const { key, title } of identity) {
        if (await repository.getConfig(key).catch(() => '')) continue;
        const value = await vscode.window.showInputBox({
          title,
          prompt: 'Save this Git author setting for the selected repository.',
          validateInput: text => text.trim() ? undefined : 'Enter a value.',
          ignoreFocusOut: true
        });
        if (!value?.trim()) return false;
        changes.push({ key, value: value.trim() });
      }
      if (!changes.length) throw error;
      for (const { key, value } of changes) await repository.setConfig(key, value);
      await repository.status();
      if (!repository.state.indexChanges.length || repository.state.mergeChanges.length) {
        throw new Error('The staged changes changed. Review them before committing.');
      }
      await repository.commit(message, options);
    }
    return true;
  }

  private async switchBranch(repository: Repository): Promise<void> {
    const head = repository.state.HEAD;
    const branches = (await repository.getBranches({ remote: false }))
      .flatMap(branch => branch.name && branch.name !== head?.name ? [branch.name] : []);
    if (!branches.length) {
      this.notice = { text: 'There are no other local branches. Create a branch to get started.' };
      return;
    }
    const branch = await vscode.window.showQuickPick(branches, { title: 'Switch Branch' });
    if (branch) {
      await this.confirmHead(repository, head);
      await repository.checkout(branch);
    }
  }

  private async confirmHead(repository: Repository, original: Repository['state']['HEAD']): Promise<void> {
    await repository.status();
    const head = repository.state.HEAD;
    if (head?.name !== original?.name || head?.commit !== original?.commit
      || head?.upstream?.remote !== original?.upstream?.remote
      || head?.upstream?.name !== original?.upstream?.name) {
      throw new Error('The branch changed while the action was open. Try again on the current branch.');
    }
  }

  private async push(repository: Repository): Promise<void> {
    const head = repository.state.HEAD;
    if (!head?.name || !head.commit) return;
    if (head.upstream) {
      await repository.push(head.upstream.remote,
        `refs/heads/${head.name}:refs/heads/${head.upstream.name}`);
    } else {
      const remotes = repository.state.remotes.filter(remote => !remote.isReadOnly);
      const remote = await vscode.window.showQuickPick(remotes.map(remote => ({
        label: remote.name, description: safeRemoteLabel(remote.pushUrl ?? remote.fetchUrl)
      })), { title: `Push ${head.name} and set its upstream` });
      if (!remote) return;
      await this.confirmHead(repository, head);
      await repository.push(remote.label, `refs/heads/${head.name}`, true);
    }

    const pending = this.pending(repository);
    if (pending?.branch === head.name && repository.state.HEAD?.upstream?.remote === 'origin'
      && matchesTarget(repository.state.remotes.find(remote => remote.name === 'origin')?.fetchUrl, pending.target)) {
      await this.context.workspaceState.update(this.pendingKey(repository), undefined);
    }
    this.notice = { text: 'Push completed.' };
  }

  private async refreshGitHubAccount(): Promise<void> {
    if (!vscode.workspace.isTrusted) return;
    const lookup = ++this.accountLookup;
    const session = await vscode.authentication.getSession('github', githubScopes, { silent: true })
      .then(result => result, () => undefined);
    if (lookup !== this.accountLookup) return;
    this.githubAccount = session?.account.label ?? null;
    this.render();
  }

  private async githubSession(): Promise<vscode.AuthenticationSession> {
    const session = await vscode.authentication.getSession('github', githubScopes, { createIfNone: true });
    this.accountLookup++;
    this.githubAccount = session.account.label;
    return session;
  }

  private async signIn(): Promise<GitHubClient> {
    return new GitHubClient((await this.githubSession()).accessToken);
  }

  private async publish(repository: Repository): Promise<void> {
    const head = repository.state.HEAD;
    if (!head?.name || !head.commit || repository.state.remotes.length || this.pending(repository)) return;

    const session = await this.githubSession();
    const client = new GitHubClient(session.accessToken);
    const { login } = await client.currentUser();
    const name = await vscode.window.showInputBox({
      title: `New GitHub Repository for ${login}`,
      prompt: 'Repository name',
      value: (basename(repository.rootUri.fsPath).replace(/[^a-z\d_.-]+/gi, '-') || 'repository').slice(0, 100),
      validateInput: value => validRepositoryName(value.trim()) ? undefined
        : 'Use 1–100 letters, numbers, periods, hyphens, or underscores.',
      ignoreFocusOut: true
    });
    if (!name) return;

    const visibility = await vscode.window.showQuickPick([
      { label: 'Private', description: 'Default', private: true },
      { label: 'Public', description: 'Visible to anyone', private: false }
    ], { title: `Visibility for ${login}/${name.trim()}`, ignoreFocusOut: true });
    if (!visibility) return;

    const confirmation = await vscode.window.showInformationMessage(
      `Publish ${head.name} to ${login}/${name.trim()}?`,
      { modal: true, detail: `GitTree will create a ${visibility.label.toLowerCase()} repository and upload the branch’s committed history.` },
      'Publish'
    );
    if (confirmation !== 'Publish') return;

    await this.confirmHead(repository, head);
    if (repository.state.remotes.length) throw new Error('A remote was added while publishing. Check your remotes and try again.');

    const target = await client.createRepository(name.trim(), visibility.private);
    const pending = { target, branch: head.name };
    await this.context.workspaceState.update(this.pendingKey(repository), pending);
    await this.finishPublish(repository, session);
  }

  private async finishPublish(repository: Repository, session?: vscode.AuthenticationSession): Promise<void> {
    const pending = this.pending(repository);
    if (!pending) return;
    const url = repositoryUrl(pending.target);
    try {
      await repository.status();
      const { remotes, HEAD: head } = repository.state;
      const origin = remotes.find(remote => remote.name === 'origin');
      if (head?.name !== pending.branch || !head.commit) {
        throw new Error(`Switch to ${pending.branch} to finish its first push.`);
      }
      if (!origin && remotes.length) throw new Error('Another remote was added. Check your remotes before continuing.');
      if (origin && (!matchesTarget(origin.fetchUrl, pending.target)
        || !matchesTarget(origin.pushUrl ?? origin.fetchUrl, pending.target))) {
        throw new Error('The existing origin points to another repository.');
      }
      if (!origin) await repository.addRemote('origin', `${url}.git`);
      const remoteUrl = origin?.pushUrl ?? origin?.fetchUrl ?? `${url}.git`;
      if (/^https:\/\/github\.com\//i.test(remoteUrl)) {
        const gitPath = this.api?.git?.path;
        if (!gitPath) throw new Error('VS Code Git is unavailable. Reload the window and finish publishing.');
        const credentials = session ?? await this.githubSession();
        await this.confirmHead(repository, head);
        const currentOrigin = repository.state.remotes.find(remote => remote.name === 'origin');
        if ((currentOrigin?.pushUrl ?? currentOrigin?.fetchUrl) !== remoteUrl) {
          throw new Error('The push destination changed. Check origin and try again.');
        }
        this.notice = { text: `Uploading committed files to ${pending.target.owner}/${pending.target.repo}…` };
        this.render();
        await pushPublishedBranch(gitPath, repository.rootUri.fsPath, remoteUrl, pending.branch, credentials.accessToken);
        await repository.status();
      } else {
        await repository.push('origin', `refs/heads/${pending.branch}`, true);
      }
      await this.context.workspaceState.update(this.pendingKey(repository), undefined);
      this.notice = { text: 'Repository published.', link: url };
    } catch (error) {
      this.notice = { text: `GitHub created the repository. ${errorMessage(error)}`, error: true, link: url };
    }
  }

  private pullHead(repository: Repository) {
    const head = repository.state.HEAD;
    const upstream = head?.upstream;
    const remote = repository.state.remotes.find(remote => remote.name === upstream?.remote);
    const target = githubTarget(remote?.fetchUrl ?? remote?.pushUrl);
    if (!target || !upstream || !head?.name || !head.commit) {
      throw new Error('Push a local branch to a GitHub.com repository before opening a pull request.');
    }
    return { target, branch: upstream.name, commit: head.commit };
  }

  private async preparePullRequest(repository: Repository): Promise<PullForm> {
    const head = this.pullHead(repository);
    const client = await this.signIn();
    await client.verifyPushed(head.target, head.branch, head.commit);
    const { names, defaultBranch } = await client.branches(head.target);
    const bases = names.filter(name => name !== head.branch);
    if (!bases.length) throw new Error('GitHub needs another branch to use as the pull request base.');
    return { branch: head.branch, target: head.target, bases, defaultBase: bases.includes(defaultBranch) ? defaultBranch : bases[0] };
  }

  private async createPullRequest(repository: Repository, message: Message): Promise<void> {
    const form = this.pullForm;
    const title = message.title?.trim();
    if (!form || !title || !message.base || !form.bases.includes(message.base)) {
      throw new Error('Enter a title and select a base branch.');
    }
    await repository.status();
    const head = this.pullHead(repository);
    if (head.branch !== form.branch || repositoryUrl(head.target).toLowerCase() !== repositoryUrl(form.target).toLowerCase()) {
      throw new Error('The GitHub branch changed. Close the form and open it again for the current branch.');
    }
    const client = await this.signIn();
    await client.verifyPushed(head.target, head.branch, head.commit);
    const { pull, existing } = await client.createOrFindPullRequest(head.target, head.branch, {
      title, base: message.base, body: message.body ?? ''
    });
    this.pullForm = undefined;
    this.notice = {
      text: existing ? `Pull request #${pull.number} is already open.` : `Pull request #${pull.number} created.`,
      link: pull.html_url
    };
  }
}

function changePaths(change: Change): string[] {
  return change.renameUri ? [change.uri.fsPath, change.originalUri.fsPath] : [change.uri.fsPath];
}

function validRepositoryName(value: string): boolean {
  return /^[a-z\d_.-]{1,100}$/i.test(value) && !['.', '..'].includes(value);
}

function safeRemoteLabel(value?: string): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    return `${url.host}${url.pathname}`;
  } catch {
    return value.startsWith('git@') ? value.split('?')[0] : undefined;
  }
}

function matchesTarget(url: string | undefined, target: GitHubTarget): boolean {
  const actual = githubTarget(url);
  return !!actual && repositoryUrl(actual).toLowerCase() === repositoryUrl(target).toLowerCase();
}

function isMessage(value: unknown): value is Message {
  if (!value || typeof value !== 'object') return false;
  const message = value as Record<string, unknown>;
  return typeof message.action === 'string'
    && ['repo', 'id', 'text', 'title', 'body', 'base'].every(key =>
      message[key] === undefined || typeof message[key] === 'string');
}

function gitErrorCode(error: unknown): string | undefined {
  return error instanceof Error ? (error as Error & { gitErrorCode?: string }).gitErrorCode : undefined;
}

function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const code = gitErrorCode(error);
  const messages: Record<string, string> = {
    NoUserNameConfigured: 'Set your Git user name before committing.',
    NoUserEmailConfigured: 'Set your Git email before committing.',
    AuthenticationFailed: 'Git could not sign in to the remote. Check your Git credentials and try again.',
    PushRejected: 'The remote rejected the push. Check for incoming changes or branch protection.',
    LocalChangesOverwritten: 'Commit or stash your local changes before switching branches.',
    DirtyWorkTree: 'Your working tree has changes that Git would overwrite.',
    Conflict: 'Resolve the conflicts in VS Code Source Control and try again.'
  };
  return (code && messages[code]) || error.message.split('\n')[0] || 'The operation failed. Check Git Output for details.';
}

function sidebarHtml(cspSource: string, nonce: string, style: vscode.Uri, script: vscode.Uri): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource}; script-src 'nonce-${nonce}';">
  <link rel="stylesheet" href="${style}">
  <title>GitTree</title>
</head>
<body>
  <main id="main" aria-label="GitTree repository controls"></main>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}
