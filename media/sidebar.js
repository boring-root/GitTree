/* global acquireVsCodeApi */
'use strict';

const vscode = acquireVsCodeApi();
const main = document.getElementById('main');
main.innerHTML = `
  <section id="upload" aria-label="Upload to GitHub">
    <button class="primary" data-action="publish" disabled>Upload New Repository</button>
    <button class="primary" data-action="resume" hidden>Finish Publishing</button>
    <p id="upload-help" class="hint" hidden>Check origin to finish publishing.</p>
    <a id="pending-link" hidden>Open repository on GitHub</a>
  </section>
  <section id="setup" aria-label="Repository setup">
    <p id="setup-text"></p>
    <div class="actions">
      <button data-action="open">Open Repository</button>
      <button data-action="clone">Clone</button>
      <button data-action="init">Initialize Repository</button>
    </div>
  </section>
  <p id="status" role="status" aria-live="polite"></p>
  <a id="result" hidden>Open on GitHub</a>
  <section class="connection" aria-labelledby="connection-title">
    <h2 id="connection-title">GitHub connection</h2>
    <dl>
      <dt>GitHub account</dt>
      <dd><span id="github-account"></span> <button data-action="signIn" hidden>Sign in to GitHub</button></dd>
      <dt>Project on GitHub</dt>
      <dd>
        <span id="project-connection-empty" class="hint"></span>
        <ul id="project-connections"></ul>
      </dd>
    </dl>
  </section>
  <details class="assistant-chat">
    <summary>AI Chat</summary>
    <p id="chat-help" class="hint">Ask a Git question or give an instruction, such as “Create a branch called docs”. <span id="chat-privacy"></span></p>
    <button type="button" data-action="chatChooseModel" hidden>Choose Model</button>
    <ol id="chat-turns" aria-label="AI Chat conversation" aria-live="polite"></ol>
    <div id="chat-proposal" hidden>
      <p id="chat-action-title"></p>
      <p id="chat-action-detail" class="hint"></p>
      <div class="actions">
        <button class="primary" type="button" data-action="chatRun">Run Action</button>
        <button type="button" data-action="chatDismiss">Dismiss</button>
      </div>
    </div>
    <form id="chat-form">
      <label for="chat-input" class="sr-only">Git question or instruction</label>
      <textarea id="chat-input" rows="2" maxlength="2000" aria-describedby="chat-help" placeholder="Ask GitTree…" required></textarea>
      <div class="actions">
        <button id="chat-send" type="submit" class="primary" disabled>Send</button>
        <button type="button" data-action="chatCancel" hidden>Stop</button>
      </div>
    </form>
    <p id="chat-status" class="hint" role="status"></p>
  </details>
  <div id="repository" hidden>
    <label for="repositories">Repository</label>
    <div class="repository-picker">
      <select id="repositories"></select>
      <button data-action="refresh" title="Refresh repository">Refresh</button>
    </div>
    <p id="branch-status"></p>
    <div class="actions">
      <button data-action="switch" data-capability="canBranch">Switch branch</button>
      <button data-action="branch" data-capability="canBranch">New branch</button>
      <button data-action="fetch" data-capability="canFetch">Fetch</button>
      <button data-action="pull" data-capability="canPull">Pull</button>
      <button data-action="push" data-capability="canPush">Push</button>
    </div>
    <p id="remote-help" class="hint"></p>
    <form id="commit-form">
      <label for="commit-message">Commit message</label>
      <textarea id="commit-message" rows="2" required></textarea>
      <button class="primary" type="submit">Commit Staged</button>
      <p id="commit-help" class="hint"></p>
    </form>
    <section class="changes" aria-labelledby="conflicts-title" id="conflicts-group" hidden>
      <h2 id="conflicts-title">Conflicts</h2>
      <ul id="conflicts"></ul>
    </section>
    <section class="changes" aria-labelledby="staged-title">
      <h2 id="staged-title">Staged Changes</h2>
      <ul id="staged"></ul>
    </section>
    <section class="changes" aria-labelledby="working-title">
      <div class="changes-heading">
        <h2 id="working-title">Working Tree</h2>
        <button type="button" data-action="stageAll" disabled>Stage All</button>
      </div>
      <ul id="working"></ul>
    </section>
    <section class="github" aria-labelledby="github-title">
      <h2 id="github-title">GitHub</h2>
      <div class="actions">
        <button data-action="openPullForm">New Pull Request</button>
      </div>
      <p id="github-help" class="hint"></p>
      <form id="pull-form" hidden>
        <p id="pull-target"></p>
        <label for="base">Base branch</label>
        <select id="base" required></select>
        <label for="pull-title">Title</label>
        <input id="pull-title" required>
        <label for="pull-body">Description</label>
        <textarea id="pull-body" rows="4"></textarea>
        <div class="actions">
          <button class="primary" type="submit">Create Pull Request</button>
          <button data-action="closePullForm" type="button">Cancel</button>
        </div>
      </form>
    </section>
  </div>
`;

const element = id => document.getElementById(id);
const actionButton = action => main.querySelector(`button[data-action="${action}"]`);
const commitForm = element('commit-form');
const commitMessage = element('commit-message');
const pullForm = element('pull-form');
const repositoryPicker = element('repositories');
const drafts = new Map();
const listContents = new Map();
let model;
let pullKey;
let connectionLinks;
let chatTranscript;

function send(action, payload = {}) {
  vscode.postMessage({ action, repo: model?.repo, ...payload });
}

main.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (button) send(button.dataset.action, { id: button.dataset.id });
});
repositoryPicker.addEventListener('change', () => send('select', { repo: repositoryPicker.value }));
commitMessage.addEventListener('input', () => {
  drafts.set(model.repo, commitMessage.value);
  commitForm.querySelector('button').disabled = model.busy || !model.canCommit || !commitMessage.value.trim();
});
commitForm.addEventListener('submit', event => {
  event.preventDefault();
  if (commitMessage.value.trim()) send('commit', { text: commitMessage.value });
});
pullForm.addEventListener('submit', event => {
  event.preventDefault();
  send('createPull', {
    title: element('pull-title').value,
    body: element('pull-body').value,
    base: element('base').value
  });
});
element('chat-form').addEventListener('submit', event => {
  event.preventDefault();
  const input = element('chat-input');
  const text = input.value.trim();
  if (!text || !model?.chat.allowed || model.busy) return;
  send('chatSend', { text });
  input.value = '';
  element('chat-send').disabled = true;
});

window.addEventListener('message', event => {
  if (event.data?.type === 'state') render(event.data);
});

function render(next) {
  const previousRepo = model?.repo;
  model = next;
  actionButton('publish').hidden = !!model.pendingUrl;
  actionButton('publish').disabled = model.busy || !model.gitReady;
  actionButton('resume').hidden = !model.pendingUrl;
  actionButton('resume').disabled = model.busy || !model.canResume;
  element('upload-help').hidden = !model.pendingUrl || model.canResume;
  updateLink(element('pending-link'), model.pendingUrl);
  element('setup-text').hidden = !!model.repo;
  element('setup-text').textContent = model.setupText;
  element('repository').hidden = !model.repo;
  renderConnection();
  renderChat();

  for (const action of ['open', 'clone', 'init']) {
    actionButton(action).disabled = model.busy || !model.gitReady || (action === 'init' && !model.hasFolder);
  }
  actionButton('init').title = model.hasFolder ? '' : 'Open a folder in VS Code first.';

  if (model.repo) {
    renderRepositoryPicker();
    const tracking = model.upstream
      ? ` · ${model.upstream}${model.ahead ? ` · ${model.ahead} ahead` : ''}${model.behind ? ` · ${model.behind} behind` : ''}`
      : '';
    element('branch-status').textContent = model.branch + tracking;

    for (const button of main.querySelectorAll('[data-capability]')) {
      button.disabled = model.busy || !model[button.dataset.capability];
    }

    actionButton('refresh').disabled = model.busy;
    actionButton('push').textContent = model.pushLabel;
    element('remote-help').textContent = !model.canBranch ? 'Create a commit to work with branches.'
      : model.canFetch && !model.canPull ? 'Push this branch to set its upstream.' : '';

    if (model.clearCommit) drafts.delete(model.repo);
    if (model.clearCommit || previousRepo !== model.repo) commitMessage.value = drafts.get(model.repo) ?? '';
    commitMessage.disabled = model.busy;
    commitForm.querySelector('button').disabled = model.busy || !model.canCommit || !commitMessage.value.trim();
    element('commit-help').textContent = model.conflicts.length ? 'Resolve conflicts in Source Control before committing.'
      : model.canCommit ? '' : 'Stage files to include them in the commit.';

    renderList('conflicts', model.conflicts);
    renderList('staged', model.staged);
    renderList('working', model.working);
    actionButton('stageAll').disabled = model.busy || !model.working.length;
    element('conflicts-group').hidden = !model.conflicts.length;
    renderGitHub();
  }

  element('status').textContent = model.notice?.text ?? (model.busy ? 'Working…' : '');
  element('status').classList.toggle('error', !!model.notice?.error);
  updateLink(element('result'), model.pendingUrl ? undefined : model.notice?.link);
}

function renderChat() {
  const { turns, model: activeModel, local, preferredModel, allowed, sending, proposal } = model.chat;
  const input = element('chat-input');
  input.disabled = model.busy || !allowed;
  element('chat-send').disabled = input.disabled;
  actionButton('chatCancel').hidden = !sending;
  const chooser = actionButton('chatChooseModel');
  chooser.hidden = !local || !allowed;
  chooser.disabled = model.busy;
  element('chat-privacy').textContent = local
    ? 'Ollama runs the model on this computer.'
    : 'Your message and a Git status summary go to the selected VS Code AI model.';
  element('chat-status').textContent = !allowed ? 'Trust this workspace to use AI Chat.'
    : sending ? `Waiting for ${activeModel ?? (local ? 'Ollama' : 'the VS Code AI model')}…`
    : activeModel ? `${activeModel} · ${local ? 'Local Ollama' : 'VS Code'}`
    : local ? `${preferredModel || 'Automatic'} · Local Ollama` : '';
  element('chat-proposal').hidden = !proposal;
  if (proposal) {
    element('chat-action-title').textContent = proposal.label;
    element('chat-action-detail').textContent = proposal.detail;
    for (const action of ['chatRun', 'chatDismiss']) {
      const button = actionButton(action);
      button.dataset.id = proposal.id;
      button.disabled = model.busy;
    }
  }

  const signature = JSON.stringify(turns);
  if (signature === chatTranscript) return;
  chatTranscript = signature;
  const transcript = element('chat-turns');
  transcript.replaceChildren(...turns.map(turn => {
    const li = document.createElement('li');
    const author = document.createElement('strong');
    author.textContent = turn.role === 'user' ? 'You' : 'AI';
    const content = document.createElement('p');
    content.textContent = turn.text;
    li.append(author, content);
    return li;
  }));
  transcript.scrollTop = transcript.scrollHeight;
}

function renderConnection() {
  const account = model.githubAccount;
  element('github-account').textContent = account ? `@${account}`
    : !model.canSignIn ? 'Trust this workspace to sign in.'
    : account === undefined ? 'Checking sign-in…' : 'Not signed in to GitTree';
  actionButton('signIn').hidden = !model.canSignIn || account !== null;
  actionButton('signIn').disabled = model.busy;

  const links = model.githubRepositories;
  const empty = element('project-connection-empty');
  empty.hidden = !!links.length;
  empty.textContent = model.repo ? 'No GitHub repository linked yet.' : 'Open a project folder to see its connection.';
  const signature = JSON.stringify(links);
  if (signature === connectionLinks) return;
  connectionLinks = signature;
  element('project-connections').replaceChildren(...links.map(link => {
    const row = document.createElement('li');
    const anchor = document.createElement('a');
    anchor.textContent = link.label;
    updateLink(anchor, link.url);
    if (link.direction) row.append(`${link.direction} `);
    row.append(anchor);
    if (links.length > 1) row.append(` (${link.remote})`);
    return row;
  }));
}

function renderRepositoryPicker() {
  const items = model.repositories;
  if (repositoryPicker.options.length !== items.length ||
    items.some((item, index) => repositoryPicker.options[index]?.value !== item.id ||
      repositoryPicker.options[index]?.text !== item.label)) {
    repositoryPicker.replaceChildren(...items.map(item => {
      const option = new Option(item.label, item.id);
      option.title = item.path;
      return option;
    }));
  }
  repositoryPicker.value = model.repo;
  repositoryPicker.disabled = model.busy;
}

function renderList(group, files) {
  const list = element(group);
  const signature = JSON.stringify(files);
  if (listContents.get(group) !== signature) {
    listContents.set(group, signature);
    list.replaceChildren();
    if (!files.length) {
      const empty = document.createElement('li');
      empty.className = 'hint';
      empty.textContent = group === 'staged' ? 'No staged changes' : 'No unstaged changes';
      list.append(empty);
    }
    for (const file of files) {
      const row = document.createElement('li');
      row.className = 'file';
      const diff = fileButton('diff', file, file.name);
      diff.className = 'file-name';
      diff.title = file.path;
      diff.setAttribute('aria-label', `Review ${file.path}`);
      row.append(diff);
      if (group !== 'conflicts') {
        const action = group === 'staged' ? 'unstage' : 'stage';
        const button = fileButton(action, file, action === 'stage' ? 'Stage' : 'Unstage');
        button.setAttribute('aria-label', `${button.textContent} ${file.path}`);
        row.append(button);
      }
      list.append(row);
    }
  }
  for (const button of list.querySelectorAll('button')) button.disabled = model.busy;
}

function fileButton(action, file, label) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.dataset.action = action;
  button.dataset.id = file.id;
  return button;
}

function renderGitHub() {
  actionButton('openPullForm').disabled = model.busy || !model.canPullRequest || !!model.pullForm;
  element('github-help').textContent = model.canFetch && !model.canPullRequest
    ? 'Push to a GitHub.com upstream to open a pull request.' : '';

  const form = model.pullForm;
  const key = form ? JSON.stringify([model.repo, form.target, form.branch, form.bases]) : undefined;
  pullForm.hidden = !form;
  if (form && key !== pullKey) {
    element('pull-target').textContent = `${form.target.owner}/${form.target.repo} · ${form.branch}`;
    element('base').replaceChildren(...form.bases.map(branch => new Option(branch, branch)));
    element('base').value = form.defaultBase;
    element('pull-title').value = '';
    element('pull-body').value = '';
    if (!model.busy) element('pull-title').focus();
  }
  pullKey = key;
  for (const control of pullForm.elements) control.disabled = model.busy;
}

function updateLink(link, url) {
  const safe = typeof url === 'string' && url.startsWith('https://github.com/');
  link.hidden = !safe;
  if (safe) link.href = url;
  else link.removeAttribute('href');
}

send('ready');
