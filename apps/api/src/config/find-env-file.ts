import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The workspace-root `.env` (next to pnpm-workspace.yaml), so the API, tests and Prisma all read one file. */
export function findRootEnvFile(from: string): string | undefined {
  for (let dir = from; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) {
      const envFile = join(dir, '.env');
      return existsSync(envFile) ? envFile : undefined;
    }
    if (dirname(dir) === dir) return undefined;
  }
}
