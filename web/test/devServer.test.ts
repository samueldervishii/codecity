import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createServer, type ViteDevServer } from 'vite';
import { afterEach, expect, it } from 'vitest';
import config from '../vite.config.ts';

let server: ViteDevServer | undefined;
let root = '';
afterEach(async () => {
  await server?.close();
  await fs.rm(root, { recursive: true, force: true });
});

// Vite's file watcher ignores a second change to a file within 50 ms. The dev server then kept serving
// a half-finished file, "pick is not defined", until it was restarted.
it('serves the last version of a file that is saved twice in quick succession', async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'codeverse-dev-'));
  const file = path.join(root, 'file.ts');
  await fs.writeFile(file, 'export const version = "first";');
  server = await createServer({
    root, configFile: false, logLevel: 'silent', cacheDir: path.join(root, '.vite'),
    server: { middlewareMode: true, ws: false, watch: config.server?.watch },
  });
  const served = async () => (await server!.transformRequest('/file.ts'))?.code;
  await wait(300); // the watcher needs a moment to start
  expect(await served()).toContain('first');

  await fs.writeFile(file, 'export const version = "half finished";');
  // The browser asks for the file as soon as the first change is noticed.
  await expect.poll(served, { interval: 2, timeout: 2000 }).toContain('half finished');
  await fs.writeFile(file, 'export const version = "finished";');
  await expect.poll(served, { timeout: 2000 }).toContain('"finished"');
});
