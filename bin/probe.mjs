#!/usr/bin/env node
// Runs the TypeScript sources directly. Node strips the types; it only needs help with extensionless imports.
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.startsWith('.') || /\.\w+$/.test(specifier)) return next(specifier, context);
    try {
      return next(`${specifier}.ts`, context);
    } catch {
      return next(`${specifier}/index.ts`, context);
    }
  },
});

const { main } = await import('../src/headless/cli.ts');
process.exitCode = main(process.argv.slice(2));
