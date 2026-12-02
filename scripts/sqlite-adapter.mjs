import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
export function createDatabase(path = ':memory:') {
  const sqlite = new DatabaseSync(path);
  sqlite.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS _local_migrations(name TEXT PRIMARY KEY)');
  const folder = new URL('../migrations/',import.meta.url);
  for (const file of readdirSync(folder).filter(f=>f.endsWith('.sql')).sort()) {
    if (sqlite.prepare('SELECT name FROM _local_migrations WHERE name=?').get(file)) continue;
    sqlite.exec('BEGIN');
    try { sqlite.exec(readFileSync(new URL(file,folder),'utf8')); sqlite.prepare('INSERT INTO _local_migrations VALUES (?)').run(file); sqlite.exec('COMMIT'); }
    catch(error) { sqlite.exec('ROLLBACK'); throw error; }
  }
  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql); let params = [];
      const execute = () => { const r = statement.run(...params); return {success:true,meta:{changes:Number(r.changes)}}; };
      const wrapped = {
        bind(...values) { params=values; return wrapped; },
        async first() { return statement.get(...params) || null; },
        async all() { return {results:statement.all(...params)}; },
        async run() { return execute(); },
        _execute:execute,
      }; return wrapped;
    },
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try { const results=statements.map(s=>s._execute()); sqlite.exec('COMMIT'); return results; }
      catch(error) { sqlite.exec('ROLLBACK'); throw error; }
    },
    withSession() { return db; },
    close() { sqlite.close(); },
  }; return db;
}
