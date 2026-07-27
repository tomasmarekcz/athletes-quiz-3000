import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/store.js';

test('JSON store persists shared state across store instances', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'athlete-store-'));
  const dataFile = path.join(directory, 'state.json');
  t.after(() => fs.rm(directory, { recursive: true, force: true }));

  const first = createStore({ dataFile });
  await first.init();
  await first.saveState({ target: 10, entries: [{ display: 'Martina Navratilova' }], dupBlocked: 2 });
  await first.close();

  const second = createStore({ dataFile });
  await second.init();
  assert.deepEqual(await second.getState(), {
    target: 10,
    entries: [{ display: 'Martina Navratilova' }],
    dupBlocked: 2,
  });
  await second.close();
});
