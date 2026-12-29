// Base SQLite et ses migrations.
import { chmodSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

// S'ajoutent à la fin, jamais modifiées après une version publiée.
const migrations = [
  `
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE sessions (hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE searches (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  label       TEXT NOT NULL,
  lat         REAL NOT NULL,
  lon         REAL NOT NULL,
  country     TEXT NOT NULL,
  radius      INTEGER NOT NULL,            -- mètres
  sections    TEXT NOT NULL,               -- lettres d'activité, vide : toutes
  status      TEXT NOT NULL,               -- attente, encours, contacts, fini, erreur
  message     TEXT NOT NULL DEFAULT '',
  total       INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE TABLE companies (
  search_id INTEGER NOT NULL REFERENCES searches(id) ON DELETE CASCADE,
  key       TEXT NOT NULL,
  distance  INTEGER NOT NULL,
  data      TEXT NOT NULL,
  PRIMARY KEY (search_id, key)
) WITHOUT ROWID;
CREATE INDEX companies_distance ON companies(search_id, distance);`,
  `
-- Sites déjà visités : ils ne sont pas relus à chaque recherche.
CREATE TABLE sites (host TEXT PRIMARY KEY, at INTEGER NOT NULL, data TEXT NOT NULL) WITHOUT ROWID;`,
  `
-- Fichiers importés : ils complètent de nouveau la liste à chaque actualisation.
CREATE TABLE imports (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  search_id INTEGER NOT NULL REFERENCES searches(id) ON DELETE CASCADE,
  data      TEXT NOT NULL
);
CREATE INDEX imports_search ON imports(search_id);`,
  `
-- Nombre d'entreprises avec e-mail voulu : le rayon s'élargit jusqu'à l'atteindre. 0 : pas d'objectif.
ALTER TABLE searches ADD COLUMN goal INTEGER NOT NULL DEFAULT 0;`,
];

export function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=10000; PRAGMA foreign_keys=ON;');
  let v = db.prepare('PRAGMA user_version').get().user_version;
  if (v > migrations.length) throw new Error('cette base vient d’une version plus récente de Knockador');
  for (; v < migrations.length; v++) {
    tx(db, () => db.exec(`${migrations[v]}; PRAGMA user_version=${v + 1};`));
  }
  if (file !== ':memory:') chmodSync(file, 0o600);
  return db;
}

export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const getSetting = (db, key) => db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value ?? '';
export const setSetting = (db, key, value) =>
  db.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
export const dropSetting = (db, key) => db.prepare('DELETE FROM settings WHERE key=?').run(key);
