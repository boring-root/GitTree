const assert = require('node:assert/strict');
const test = require('node:test');
const { GitHubClient, githubRepositoryLinks, githubTarget } = require('../dist/github');

const target = { owner: 'octocat', repo: 'example' };
const draft = { title: 'Add readme', body: 'How to use it', base: 'main' };

function fixture(responses) {
  const calls = [];
  const client = new GitHubClient('test-token', async (url, options) => {
    calls.push({ url: new URL(url), options });
    const response = responses.shift();
    assert.ok(response, 'unexpected API call');
    return Response.json(response.body, { status: response.status ?? 200 });
  });
  return { client, calls };
}

test('recognizes HTTPS and SSH GitHub.com remotes and rejects other hosts', () => {
  assert.deepEqual(githubTarget('https://github.com/octocat/example.git'), target);
  assert.deepEqual(githubTarget('git@github.com:octocat/example.git'), target);
  assert.deepEqual(githubTarget('ssh://git@github.com/octocat/example'), target);
  assert.equal(githubTarget('https://github.com.other.test/octocat/example'), undefined);
  assert.equal(githubTarget('https://github.com/octocat/..'), undefined);
});

test('shows the tracked GitHub destination first and preserves distinct push destinations', () => {
  const remotes = [
    {
      name: 'origin',
      fetchUrl: 'https://user:secret@github.com/team/project.git',
      pushUrl: 'git@github.com:team/project.git'
    },
    {
      name: 'work',
      fetchUrl: 'git@github.com:another/project.git',
      pushUrl: 'git@github.com:my-fork/project.git'
    },
    { name: 'local', fetchUrl: '/tmp/remote.git' }
  ];
  const links = githubRepositoryLinks(remotes, 'work');
  assert.deepEqual(links.map(({ label, direction }) => [label, direction]), [
    ['another/project', 'Pull from'], ['my-fork/project', 'Push to'], ['team/project', undefined]
  ]);
  assert.equal(links[2].url, 'https://github.com/team/project');
  assert.equal(githubRepositoryLinks(remotes)[0].remote, 'origin');
});

test('creates an empty private repository for the signed-in user', async () => {
  const { client, calls } = fixture([{ status: 201, body: { name: 'example', owner: { login: 'octocat' } } }]);
  assert.deepEqual(await client.createRepository('example', true), target);
  assert.equal(calls[0].url.pathname, '/user/repos');
  assert.equal(calls[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].options.body), { name: 'example', private: true });
});

test('retrieves all base branches across pages', async () => {
  const branches = Array.from({ length: 100 }, (_, index) => ({ name: `branch-${index}` }));
  const { client, calls } = fixture([
    { body: { default_branch: 'main' } }, { body: branches }, { body: [{ name: 'main' }] }
  ]);
  const result = await client.branches(target);
  assert.equal(result.defaultBranch, 'main');
  assert.equal(result.names.length, 101);
  assert.equal(calls[2].url.searchParams.get('page'), '2');
});

test('verifies a pushed branch with a slash and detects a mismatched commit', async () => {
  const { client, calls } = fixture([
    { body: { commit: { sha: 'abc' } } }, { body: { commit: { sha: 'def' } } }
  ]);
  await client.verifyPushed(target, 'feat/readme', 'abc');
  assert.equal(calls[0].url.pathname, '/repos/octocat/example/branches/feat%2Freadme');
  await assert.rejects(client.verifyPushed(target, 'feat/readme', 'abc'), /branch tip differ/);
});

test('creates a pull request only after checking for an existing one', async () => {
  const pull = { number: 3, html_url: 'https://github.com/octocat/example/pull/3' };
  const { client, calls } = fixture([{ body: [] }, { status: 201, body: pull }]);
  assert.deepEqual(await client.createOrFindPullRequest(target, 'feature/test', draft), { pull, existing: false });
  assert.equal(calls[0].url.searchParams.get('head'), 'octocat:feature/test');
  assert.deepEqual(JSON.parse(calls[1].options.body), { ...draft, head: 'feature/test' });

  const existing = fixture([{ body: [pull] }]);
  assert.deepEqual(await existing.client.createOrFindPullRequest(target, 'feature/test', draft), { pull, existing: true });
  assert.equal(existing.calls.length, 1);
});

test('recovers a concurrent duplicate pull request without submitting again', async () => {
  const pull = { number: 3, html_url: 'https://github.com/octocat/example/pull/3' };
  const { client, calls } = fixture([
    { body: [] }, { status: 422, body: { message: 'Validation Failed' } }, { body: [pull] }
  ]);
  assert.deepEqual(await client.createOrFindPullRequest(target, 'feature/test', draft), { pull, existing: true });
  assert.deepEqual(calls.map(call => call.options.method), ['GET', 'POST', 'GET']);
});

test('preserves actionable GitHub error information', async () => {
  const { client } = fixture([{ status: 403, body: { message: 'Resource not accessible' } }]);
  await assert.rejects(client.createRepository('example', false), /403.*Resource not accessible/);
});
