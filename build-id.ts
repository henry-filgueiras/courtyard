import { execSync } from 'node:child_process';

/** The commit this is built from, with + when there are uncommitted changes. */
export function buildId(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
  const git = (args: string): string => execSync(`git ${args}`, { cwd: import.meta.dirname, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  try {
    return git('rev-parse --short=7 HEAD') + (git('status --porcelain') ? '+' : '');
  } catch {
    return 'dev';
  }
}
