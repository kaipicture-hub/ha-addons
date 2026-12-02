"""Datenbank (SQLite) – alle Daten liegen im Add-on-Ordner /data, nicht in Home Assistant."""
import json
import os
import sqlite3
import threading
from datetime import date

DATA_DIR = os.environ.get("DATA_DIR", "/data")
DB_PATH = os.path.join(DATA_DIR, "fitness.db")
IMG_DIR = os.path.join(DATA_DIR, "images")

_lock = threading.RLock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS exercises (
  id INTEGER PRIMARY KEY,
  wger_id INTEGER UNIQUE,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  category TEXT DEFAULT '',
  muscles TEXT DEFAULT '[]',
  muscles_secondary TEXT DEFAULT '[]',
  equipment TEXT DEFAULT '[]',
  image_url TEXT DEFAULT '',
  image_local TEXT DEFAULT '',
  license TEXT DEFAULT '',
  knee_safe INTEGER,           -- NULL = unbekannt, 1 = knieschonend, 0 = meiden
  favorite INTEGER DEFAULT 0,
  custom INTEGER DEFAULT 0,
  notes TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  location TEXT DEFAULT 'Zuhause',
  notes TEXT DEFAULT '',
  created TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS plan_items (
  id INTEGER PRIMARY KEY,
  plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  exercise_id INTEGER NOT NULL REFERENCES exercises(id),
  position INTEGER DEFAULT 0,
  sets INTEGER DEFAULT 3,
  reps INTEGER,
  weight REAL,
  duration_s INTEGER,
  rest_s INTEGER DEFAULT 60,
  note TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY,
  plan_id INTEGER REFERENCES plans(id) ON DELETE SET NULL,
  name TEXT DEFAULT '',
  location TEXT DEFAULT 'Zuhause',
  started TEXT NOT NULL,
  finished TEXT,
  note TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS session_sets (
  id INTEGER PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  exercise_id INTEGER NOT NULL REFERENCES exercises(id),
  position INTEGER DEFAULT 0,
  set_no INTEGER DEFAULT 1,
  reps INTEGER,
  weight REAL,
  duration_s INTEGER,
  done INTEGER DEFAULT 0,
  note TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS fasting_log (
  date TEXT PRIMARY KEY,
  day_type TEXT,               -- 'fast' | 'eat' (nur gesetzt, wenn manuell geändert)
  done INTEGER,                -- Fasttag geschafft? 1/0/NULL
  kcal INTEGER,
  note TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS body (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  weight REAL,
  waist REAL,
  note TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE INDEX IF NOT EXISTS idx_sets_ex ON session_sets(exercise_id);
CREATE INDEX IF NOT EXISTS idx_sessions_started ON sessions(started);
"""

JSON_COLS = ("muscles", "muscles_secondary", "equipment", "images")


def connect():
    os.makedirs(DATA_DIR, exist_ok=True)
    os.makedirs(IMG_DIR, exist_ok=True)
    con = sqlite3.connect(DB_PATH, check_same_thread=False)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    con.execute("PRAGMA journal_mode = WAL")
    con.executescript(SCHEMA)
    _migrate(con)
    return con


def _migrate(con):
    """Neue Spalten für bestehende Datenbanken nachrüsten."""
    cols = {r[1] for r in con.execute("PRAGMA table_info(exercises)")}
    for name, ddl in (("images", "TEXT DEFAULT '[]'"), ("video_url", "TEXT DEFAULT ''"),
                      ("wger_video", "TEXT DEFAULT ''"), ("katalog", "TEXT DEFAULT ''")):
        if name not in cols:
            con.execute(f"ALTER TABLE exercises ADD COLUMN {name} {ddl}")
    con.commit()


_con = None


def con():
    global _con
    if _con is None:
        _con = connect()
    return _con


def q(sql, args=()):
    with _lock:
        return [dict(r) for r in con().execute(sql, args).fetchall()]


def q1(sql, args=()):
    rows = q(sql, args)
    return rows[0] if rows else None


def ex(sql, args=()):
    with _lock:
        c = con()
        cur = c.execute(sql, args)
        c.commit()
        return cur.lastrowid


def many(sql, rows):
    with _lock:
        c = con()
        c.executemany(sql, rows)
        c.commit()


def exercise_row(r):
    if r is None:
        return None
    for k in JSON_COLS:
        try:
            r[k] = json.loads(r.get(k) or "[]")
        except ValueError:
            r[k] = []
    try:
        r["katalog"] = json.loads(r.get("katalog") or "null")
    except ValueError:
        r["katalog"] = None
    r["has_image"] = bool(r.get("image_local") or r.get("image_url"))
    # Anzahl Bilder für die Bewegungs-Animation (eigenes Foto ersetzt die wger-Bilder)
    if r.get("custom"):
        r["image_count"] = 1 if r["has_image"] else 0
    else:
        r["image_count"] = len(r.get("images") or []) or (1 if r["has_image"] else 0)
    return r


def get_setting(key, default=None):
    r = q1("SELECT value FROM settings WHERE key=?", (key,))
    return r["value"] if r else default


def set_setting(key, value):
    ex("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
       (key, value))


def today():
    return date.today().isoformat()
