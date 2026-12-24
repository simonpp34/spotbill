// Cloudflare D1's interface on Node's built-in SQLite, for tests and the local demo.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export function openDb(file = ':memory:') {
  const raw = new DatabaseSync(file);
  raw.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const prepare = sql => {
    let args = [];
    const st = raw.prepare(sql);
    return {
      bind(...a) { if (a.includes(undefined)) throw new Error('D1 rejects undefined: ' + sql); args = a; return this; },
      first: async () => st.get(...args) ?? null,
      all: async () => ({ results: st.all(...args) }),
      run: async () => ({ meta: { changes: Number(st.run(...args).changes) } }),
      go: () => st.run(...args)
    };
  };
  return { raw, prepare, async batch(list) { raw.exec('BEGIN'); try { list.forEach(s => s.go()); raw.exec('COMMIT'); } catch (e) { raw.exec('ROLLBACK'); throw e; } } };
}
