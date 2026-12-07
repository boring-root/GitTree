const assert = require('node:assert/strict');
const Module = require('node:module');
const { basename } = require('node:path');
const test = require('node:test');

const disposable = () => ({ dispose() {} });
const uri = path => ({
  fsPath: path,
  toString: () => `file://${path}`
});
const unchanged = disposable;

test('guides repository upload, shows the account, and reviews AI chat actions', async t => {
  const originalLoad = Module._load;
  const originalFetch = global.fetch;
  const root = uri('/checkout');
  const state = {
    HEAD: { name: 'main' },
    remotes: [],
    indexChanges: [],
    workingTreeChanges: [],
    untrackedChanges: [],
    mergeChanges: [],
    onDidChange: unchanged
  };
  let provider;
  let messages;
  let UI;
  let pushes = 0;
  let creates = 0;
  let adds = 0;
  let signIns = 0;
  let authSession;
  let sessionChange;
  let stagedDiff = 'first draft';
  let aiProvider = 'vscode';
  let preferredModel;
  let modelChoice = 'qwen3:8b';
  const commits = [];
  const folderOpens = [];
  const repository = {
    rootUri: root,
    state,
    async status() {},
    async diff(cached) {
      assert.equal(cached, true);
      return stagedDiff;
    },
    async commit(message) {
      commits.push(message);
    },
    async addRemote(name, url) {
      adds++;
      state.remotes.push({ name, fetchUrl: url, pushUrl: url });
    }
  };
  const api = {
    git: { path: '/usr/bin/git' },
    repositories: [],
    async getRepositoryRoot() { return null; },
    async init(folder) {
      assert.equal(folder, root);
      this.repositories.push(repository);
      return repository;
    },
    onDidChangeState: unchanged,
    onDidOpenRepository: unchanged,
    onDidCloseRepository: unchanged
  };
  const vscode = {
    Uri: { joinPath: () => root },
    ConfigurationTarget: { Global: 1 },
    CancellationTokenSource: class {
      token = { isCancellationRequested: false };
      cancel() { this.token.isCancellationRequested = true; }
      dispose() {}
    },
    LanguageModelChatMessage: {
      User: text => ({ role: 'user', text }),
      Assistant: text => ({ role: 'assistant', text })
    },
    lm: {
      async selectChatModels() {
        return [{
          name: 'Test model',
          async sendRequest(messages) {
            const prompt = JSON.stringify(messages);
            assert.doesNotMatch(prompt, /first draft|private content|octocat\/example|accessToken/);
            return {
              text: (async function* () {
                yield '{"reply":"This is a staged-only commit.","action":"commit","value":"Update README"}';
              })()
            };
          }
        }];
      }
    },
    commands: {
      async executeCommand(command, folder, options) {
        assert.equal(command, 'vscode.openFolder');
        assert.equal(folder, root);
        folderOpens.push(options.forceNewWindow);
      }
    },
    workspace: {
      isTrusted: true,
      getConfiguration: () => ({
        get: (key, fallback) => key === 'provider' ? aiProvider : preferredModel ?? fallback,
        async update(key, value, target) {
          assert.equal(key, 'ollamaModel');
          assert.equal(target, vscode.ConfigurationTarget.Global);
          preferredModel = value;
        }
      }),
      asRelativePath: () => 'checkout',
      onDidGrantWorkspaceTrust: unchanged,
      onDidChangeWorkspaceFolders: unchanged,
      onDidChangeConfiguration: unchanged,
      registerTextDocumentContentProvider: disposable
    },
    extensions: {
      onDidChange: unchanged,
      getExtension: () => ({
        activate: async () => ({ enabled: true, getAPI: () => api, onDidChangeEnablement: unchanged })
      })
    },
    window: {
      registerWebviewViewProvider(_id, instance) {
        provider = instance;
        return disposable();
      },
      showOpenDialog: async () => [root],
      showInputBox: async () => 'example',
      showQuickPick: async (options, settings) => {
        if (settings?.title !== 'Choose Ollama Model') return options[0];
        assert.deepEqual(options.map(option => option.label), ['Automatic', 'qwen2.5:3b', 'qwen3:8b']);
        return options.find(option => option.model === modelChoice);
      },
      showInformationMessage: async (_message, options) => typeof options === 'string' ? options : 'Publish'
    },
    authentication: {
      onDidChangeSessions(listener) {
        sessionChange = listener;
        return disposable();
      },
      async getSession(_provider, _scopes, options) {
        if (options.silent) return authSession;
        signIns++;
        authSession ??= { account: { label: 'octocat' }, accessToken: 'stub' };
        return authSession;
      }
    }
  };
  const pending = new Map();
  const context = {
    subscriptions: [],
    extensionUri: root,
    workspaceState: {
      get: key => pending.get(key),
      async update(key, value) {
        if (value === undefined) pending.delete(key);
        else pending.set(key, value);
      }
    }
  };

  try {
    Module._load = function (name, ...args) {
      if (name === 'vscode') return vscode;
      if (name === 'node:child_process' && basename(args[0].filename) === 'githubPush.js') {
        return {
          execFile(executable, args, options, done) {
            assert.equal(executable, api.git.path);
            assert.equal(options.cwd, root.fsPath);
            assert.deepEqual(args.slice(-4), ['push', '--set-upstream', 'origin', 'refs/heads/main']);
            assert.ok(args.includes('--config-env=http.https://github.com/octocat/example.git.extraHeader=GITTREE_GITHUB_AUTH'));
            assert.ok(!args.join(' ').includes('stub'));
            assert.equal(options.env.GITTREE_GITHUB_AUTH, 'Authorization: Basic ' + Buffer.from('x-access-token:stub').toString('base64'));
            assert.equal(options.env.GIT_TERMINAL_PROMPT, '0');
            pushes++;
            if (pushes === 1) {
              done(Object.assign(new Error('git failure'), { stderr: 'fatal: Temporary network failure. stub' }));
            } else {
              state.HEAD.upstream = { remote: 'origin', name: 'main' };
              done(null, '', '');
            }
          }
        };
      }
      return originalLoad.call(this, name, ...args);
    };
    const { activate } = require('../dist/extension');
    Module._load = originalLoad;
    global.fetch = async (input, options) => {
      const url = new URL(input);
      if (url.href === 'http://127.0.0.1:11434/api/tags') return Response.json({ models: [
        { name: 'qwen3:8b' }, { name: 'qwen2.5:3b' }, { name: 'qwen3:cloud' }
      ] });
      assert.equal(url.host, 'api.github.com');
      if (url.pathname === '/user') return Response.json({ login: 'octocat' });
      assert.equal(url.pathname, '/user/repos');
      assert.deepEqual(JSON.parse(options.body), { name: 'example', private: true });
      creates++;
      return Response.json({ name: 'example', owner: { login: 'octocat' } }, { status: 201 });
    };

    activate(context);
    provider.resolveWebviewView({
      onDidDispose: unchanged,
      webview: {
        cspSource: 'stub',
        asWebviewUri: () => root,
        onDidReceiveMessage(handler) {
          messages = handler;
          return disposable();
        },
        async postMessage(model) {
          UI = model;
        }
      }
    });
    await waitFor(() => UI?.gitReady && UI.githubAccount === null);
    assert.deepEqual(UI.githubRepositories, []);

    messages({ action: 'publish' });
    await waitFor(() => !UI.busy && folderOpens.length === 1);
    assert.deepEqual(folderOpens, [false]);

    vscode.workspace.workspaceFolders = [{ uri: root }];
    messages({ action: 'publish' });
    await waitFor(() => !UI.busy && UI.repo === root.toString());
    assert.match(UI.notice.text, /Repository initialized/);

    messages({ action: 'publish', repo: root.toString() });
    await waitFor(() => !UI.busy && UI.notice);
    assert.match(UI.notice.text, /Commit Staged/);
    assert.equal(signIns, 0);

    state.HEAD = { name: 'main', commit: 'abc123' };
    messages({ action: 'publish', repo: root.toString() });
    await waitFor(() => !UI.busy && UI.notice);
    assert.equal(UI.notice.error, true);
    assert.match(UI.notice.text, /Temporary network failure/);
    assert.doesNotMatch(UI.notice.text, /stub/);
    assert.equal(UI.pendingUrl, 'https://github.com/octocat/example');
    assert.equal(UI.canResume, true);
    assert.equal(pending.size, 1);

    messages({ action: 'resume', repo: root.toString() });
    await waitFor(() => !UI.busy && UI.notice);
    assert.equal(UI.notice.text, 'Repository published.');
    assert.equal(creates, 1);
    assert.equal(adds, 1);
    assert.equal(pushes, 2);
    assert.equal(pending.size, 0);
    assert.equal(UI.githubAccount, 'octocat');
    assert.equal(UI.githubRepositories[0].label, 'octocat/example');

    messages({ action: 'publish', repo: root.toString() });
    await waitFor(() => !UI.busy && folderOpens.length === 2);
    assert.deepEqual(folderOpens, [false, true]);
    assert.equal(signIns, 2);
    assert.equal(creates, 1);

    authSession = { account: { label: 'teammate' }, accessToken: 'stub' };
    sessionChange({ provider: { id: 'github' } });
    await waitFor(() => UI.githubAccount === 'teammate');
    assert.equal(UI.githubRepositories[0].label, 'octocat/example');

    authSession = undefined;
    sessionChange({ provider: { id: 'github' } });
    await waitFor(() => UI.githubAccount === null);
    assert.equal(UI.githubRepositories[0].label, 'octocat/example');

    messages({ action: 'signIn', repo: root.toString() });
    await waitFor(() => !UI.busy && UI.githubAccount === 'octocat');
    assert.equal(signIns, 3);
    assert.equal(creates, 1);

    await t.test('keeps chat proposals inert until approved and rejects stale staged content', async () => {
      state.indexChanges = [{ uri: uri('/checkout/README.md'), status: 0 }];
      const send = () => messages({ action: 'chatSend', repo: root.toString(), text: 'Commit the staged files as Update README' });
      const run = id => messages({ action: 'chatRun', repo: root.toString(), id });
      send();
      await waitFor(() => !UI.busy && UI.chat.proposal);
      assert.equal(UI.chat.model, 'Test model');
      assert.match(UI.chat.proposal.detail, /Update README/);
      assert.deepEqual(commits, []);
      assert.equal(UI.chat.proposal.instruction, undefined);

      run('wrong approval');
      await waitFor(() => !UI.busy && UI.chat.proposal);
      assert.deepEqual(commits, []);
      stagedDiff = 'private content changed outside GitTree';
      run(UI.chat.proposal.id);
      await waitFor(() => !UI.busy && !UI.chat.proposal);
      assert.match(UI.chat.turns.at(-1).text, /project changed/);
      assert.deepEqual(commits, []);

      send();
      await waitFor(() => !UI.busy && UI.chat.proposal);
      const approval = UI.chat.proposal.id;
      run(approval);
      await waitFor(() => !UI.busy && commits.length === 1);
      assert.deepEqual(commits, ['Update README']);
      run(approval);
      await waitFor(() => !UI.busy);
      assert.equal(commits.length, 1);
    });

    await t.test('chooses an installed local model and can return to automatic selection', async () => {
      aiProvider = 'ollama';
      assert.ok(UI.chat.turns.length);
      const choose = () => messages({ action: 'chatChooseModel', repo: root.toString() });
      choose();
      await waitFor(() => !UI.busy && UI.chat.preferredModel === 'qwen3:8b');
      assert.equal(preferredModel, 'qwen3:8b');
      assert.deepEqual(UI.chat.turns, []);
      assert.equal(UI.chat.proposal, undefined);
      modelChoice = '';
      choose();
      await waitFor(() => !UI.busy && UI.chat.preferredModel === '');
      assert.equal(preferredModel, undefined);
    });
  } finally {
    context.subscriptions.forEach(subscription => subscription.dispose());
    Module._load = originalLoad;
    global.fetch = originalFetch;
  }
});

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 25; attempt++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail('Sidebar did not reach the expected state');
}
