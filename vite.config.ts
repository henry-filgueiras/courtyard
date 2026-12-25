import { execSync } from 'node:child_process';
import { defineConfig } from 'vitest/config';

function buildId(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
  try {
    const dirty = execSync('git status --porcelain', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    return execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() + (dirty ? '+' : '');
  } catch {
    return 'dev';
  }
}

export default defineConfig({
  base: '/courtyard/',
  define: { __BUILD__: JSON.stringify(buildId()) },
  test: { include: ['tests/*.test.ts'] },
});
