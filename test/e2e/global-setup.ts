// Sleight needs no setup after install, so there is nothing to prepare:
// only check that the extension has been built.
import fs from 'node:fs';
import path from 'node:path';
import { DIST } from './harness.ts';

export default async function globalSetup() {
  if (!fs.existsSync(path.join(DIST, 'manifest.json'))) throw new Error('dist/ is missing: run npm run build first');
}
