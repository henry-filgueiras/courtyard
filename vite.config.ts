import { defineConfig } from 'vitest/config';
import { buildId } from './build-id.ts';

export default defineConfig({
  base: '/courtyard/',
  define: { __BUILD__: JSON.stringify(buildId()) },
  // Several tests play whole battles, which a shared CI runner does five times slower than a laptop.
  test: { include: ['tests/*.test.ts'], testTimeout: 20_000 },
});
