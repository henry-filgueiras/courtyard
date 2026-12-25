import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'test-results', 'playwright-report', '*.local.ts'] },
  ...tseslint.configs.recommended,
  { rules: { '@typescript-eslint/no-non-null-assertion': 'off', eqeqeq: 'error', 'no-var': 'error' } },
  { files: ['src/sim/**', 'src/random/**'], rules: { 'no-restricted-globals': ['error', 'window', 'document', 'performance', 'Date'], 'no-restricted-properties': ['error', { object: 'Math', property: 'random' }] } },
);
