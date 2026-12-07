import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const runGit = promisify(execFile);

export async function pushPublishedBranch(
  gitPath: string, cwd: string, url: string, branch: string, token: string
): Promise<void> {
  const encodedToken = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
  try {
    await runGit(gitPath, [
      '-c', 'credential.helper=',
      '-c', 'http.followRedirects=false',
      `--config-env=http.${url}.extraHeader=GITTREE_GITHUB_AUTH`,
      'push', '--set-upstream', 'origin', `refs/heads/${branch}`
    ], {
      cwd,
      timeout: 120_000,
      env: {
        ...process.env,
        GITTREE_GITHUB_AUTH: `Authorization: Basic ${encodedToken}`,
        GIT_TERMINAL_PROMPT: '0',
        GIT_ASKPASS: '',
        GIT_TRACE: '0',
        GIT_TRACE_CURL: '0',
        GIT_CURL_VERBOSE: '0',
        GIT_TRACE2: '0',
        GIT_TRACE2_EVENT: '0',
        GIT_TRACE2_PERF: '0'
      }
    });
  } catch (error) {
    const stderr = error instanceof Error && 'stderr' in error ? error.stderr : undefined;
    const line = typeof stderr === 'string' ? stderr
      .split(token).join('[redacted]').split(encodedToken).join('[redacted]')
      .split('\n').map(line => line.trim())
      .find(line => /^(remote:|fatal:|error:)/i.test(line))
      : undefined;
    throw new Error(line || 'Git could not finish the first push. Try Finish Publishing again.');
  }
}
