import type { Remote } from './git';

export interface GitHubTarget {
  owner: string;
  repo: string;
}

interface GitHubRepository {
  name: string;
  owner: { login: string };
  default_branch: string;
  html_url: string;
}

interface PullRequest {
  number: number;
  html_url: string;
}

export interface PullRequestDraft {
  title: string;
  body: string;
  base: string;
}

export function githubTarget(remoteUrl?: string): GitHubTarget | undefined {
  if (!remoteUrl) return;
  const scp = /^git@github\.com:(.+)$/i.exec(remoteUrl);
  let path = scp?.[1];
  if (!path) {
    try {
      const url = new URL(remoteUrl);
      if (!['https:', 'ssh:'].includes(url.protocol) || url.hostname.toLowerCase() !== 'github.com'
        || url.port || url.search || url.hash) return;
      path = url.pathname.replace(/^\//, '');
    } catch {
      return;
    }
  }

  const match = /^([a-z\d-]+)\/([a-z\d_.-]+)\/?$/i.exec(path);
  if (!match) return;
  const repo = match[2].replace(/\.git$/i, '');
  if (!repo || repo === '.' || repo === '..') return;
  return { owner: match[1], repo };
}

export function repositoryUrl(target: GitHubTarget): string {
  return `https://github.com/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`;
}

export function githubRepositoryLinks(remotes: readonly Remote[], upstreamRemote?: string) {
  const rank = (remote: Remote) => remote.name === upstreamRemote ? 0 : remote.name === 'origin' ? 1 : 2;
  const orderedRemotes = [...remotes].sort((left, right) => rank(left) - rank(right));
  return orderedRemotes.flatMap<{ target: GitHubTarget; remote: string; direction?: string }>(remote => {
    const fetch = githubTarget(remote.fetchUrl);
    const push = githubTarget(remote.pushUrl);
    if (fetch && push && repositoryUrl(fetch).toLowerCase() !== repositoryUrl(push).toLowerCase()) {
      return [
        { target: fetch, remote: remote.name, direction: 'Pull from' },
        { target: push, remote: remote.name, direction: 'Push to' }
      ];
    }
    const target = fetch ?? push;
    return target ? [{ target, remote: remote.name }] : [];
  }).map(({ target, remote, direction }) => ({
    label: `${target.owner}/${target.repo}`,
    url: repositoryUrl(target),
    remote,
    direction
  }));
}

export class GitHubError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export class GitHubClient {
  constructor(private readonly token: string, private readonly transport = fetch) {}

  private async request<T>(path: string, body?: object): Promise<T> {
    const response = await this.transport(`https://api.github.com${path}`, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'GitTree-VSCode'
      },
      body: body && JSON.stringify(body)
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({})) as {
        message?: string;
        errors?: { message?: string }[];
      };
      const detail = Array.isArray(error.errors)
        ? error.errors.map(item => item?.message).filter(Boolean).join(' ')
        : '';
      throw new GitHubError(response.status, [
        `GitHub returned ${response.status}.`, error.message, detail
      ].filter(Boolean).join(' '));
    }
    return await response.json() as T;
  }

  private repoPath(target: GitHubTarget): string {
    return `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`;
  }

  currentUser(): Promise<{ login: string }> {
    return this.request('/user');
  }

  async createRepository(name: string, isPrivate: boolean): Promise<GitHubTarget> {
    const repo = await this.request<GitHubRepository>('/user/repos', { name, private: isPrivate });
    return { owner: repo.owner.login, repo: repo.name };
  }

  async branches(target: GitHubTarget): Promise<{ names: string[]; defaultBranch: string }> {
    const path = this.repoPath(target);
    const repo = await this.request<GitHubRepository>(path);
    const names: string[] = [];
    for (let page = 1; ; page++) {
      const branches = await this.request<{ name: string }[]>(`${path}/branches?per_page=100&page=${page}`);
      names.push(...branches.map(branch => branch.name));
      if (branches.length < 100) break;
    }
    return { names, defaultBranch: repo.default_branch };
  }

  async verifyPushed(target: GitHubTarget, branch: string, commit: string): Promise<void> {
    const path = `${this.repoPath(target)}/branches/${encodeURIComponent(branch)}`;
    const remote = await this.request<{ commit: { sha: string } }>(path).catch((error: unknown) => {
      if (error instanceof GitHubError && error.status === 404) {
        throw new Error('GitHub could not find the upstream branch. Check repository access and push your branch.');
      }
      throw error;
    });
    if (remote.commit.sha !== commit) {
      throw new Error('The local commit and GitHub branch tip differ. Pull or push your changes before creating a pull request.');
    }
  }

  async createOrFindPullRequest(target: GitHubTarget, head: string, draft: PullRequestDraft) {
    const path = `${this.repoPath(target)}/pulls`;
    const search = new URLSearchParams({ state: 'open', head: `${target.owner}:${head}`, base: draft.base });
    const find = async () => (await this.request<PullRequest[]>(`${path}?${search}`))[0];
    const existing = await find();
    if (existing) return { pull: existing, existing: true };

    try {
      const pull = await this.request<PullRequest>(path, { ...draft, head });
      return { pull, existing: false };
    } catch (error) {
      if (error instanceof GitHubError && error.status === 422) {
        const existing = await find();
        if (existing) return { pull: existing, existing: true };
      }
      throw error;
    }
  }
}
