import fs from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';

const DEFAULT_STATE = { target: 3000, entries: [], dupBlocked: 0 };

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

async function readJsonState(dataFile) {
  try {
    return JSON.parse(await fs.readFile(dataFile, 'utf8'));
  } catch {
    return clone(DEFAULT_STATE);
  }
}

export function createStore({ dataFile, databaseUrl = process.env.DATABASE_URL }) {
  let state = clone(DEFAULT_STATE);
  let pool = null;

  return {
    async init() {
      if (!databaseUrl) {
        state = await readJsonState(dataFile);
        return;
      }

      pool = new Pool({ connectionString: databaseUrl });
      await pool.query(`
        CREATE TABLE IF NOT EXISTS game_state (
          id SMALLINT PRIMARY KEY CHECK (id = 1),
          value JSONB NOT NULL
        )
      `);
      const result = await pool.query('SELECT value FROM game_state WHERE id = 1');
      if (result.rowCount) {
        state = result.rows[0].value;
      } else {
        state = await readJsonState(dataFile);
        await pool.query('INSERT INTO game_state (id, value) VALUES (1, $1::jsonb)', [JSON.stringify(state)]);
      }
    },

    async getState() {
      return clone(state);
    },

    async saveState(nextState) {
      state = clone(nextState);
      if (pool) {
        await pool.query(
          'INSERT INTO game_state (id, value) VALUES (1, $1::jsonb) ON CONFLICT (id) DO UPDATE SET value = EXCLUDED.value',
          [JSON.stringify(state)],
        );
        return;
      }

      await fs.mkdir(path.dirname(dataFile), { recursive: true });
      await fs.writeFile(dataFile, JSON.stringify(state, null, 2));
    },

    async close() {
      await pool?.end();
    },
  };
}
