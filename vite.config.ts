import { defineConfig } from 'vitest/config';
import { buildId } from './build-id.ts';

export default defineConfig({
  base: '/courtyard/',
  define: { __BUILD__: JSON.stringify(buildId()) },
  test: { include: ['tests/*.test.ts'] },
});
