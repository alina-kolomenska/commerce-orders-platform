import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRootEnvFile } from './find-env-file.js';

function workspace(): { root: string; nested: string } {
  const root = mkdtempSync(join(tmpdir(), 'ws-'));
  writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: []');
  const nested = join(root, 'apps', 'api', 'dist', 'src');
  mkdirSync(nested, { recursive: true });
  return { root, nested };
}

describe('findRootEnvFile', () => {
  it('finds the workspace-root .env from src/ and dist/src/ alike', () => {
    const { root, nested } = workspace();
    writeFileSync(join(root, '.env'), 'X=1');
    expect(findRootEnvFile(nested)).toBe(join(root, '.env'));
  });

  it('ignores a stray .env below the workspace root, so every tool reads the same file', () => {
    const { root, nested } = workspace();
    writeFileSync(join(root, '.env'), 'X=1');
    writeFileSync(join(root, 'apps', 'api', '.env'), 'X=2');
    expect(findRootEnvFile(nested)).toBe(join(root, '.env'));
  });

  it('returns undefined when the workspace root has no .env (no fallback to a parent directory)', () => {
    const { nested } = workspace();
    expect(findRootEnvFile(nested)).toBeUndefined();
  });
});
