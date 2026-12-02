"""Fitness-Add-on: kleiner HTTP-Server (nur Python-Standardbibliothek).

Läuft hinter Home-Assistant-Ingress. Zugriff wird nur vom Ingress-Gateway erlaubt,
das Panel ist in config.yaml auf Admins beschränkt.
"""
import base64
import hashlib
import json
import mimetypes
import os
import re
import threading
import time
import urllib.request
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import db
import katalog
import wger_import

PORT = int(os.environ.get("PORT", "8099"))
DEV = os.environ.get("DEV") == "1"
INGRESS_IP = "172.30.32.2"
STATIC = os.path.join(os.path.dirname(__file__), "static")
OPTIONS_FILE = os.path.join(db.DATA_DIR, "options.json")


# ---------------------------------------------------------------- Optionen
def options():
    try:
        with open(OPTIONS_FILE, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def adf_settings():
    o = options()
    start = db.get_setting("adf_start") or o.get("adf_startdatum") or ""
    first = db.get_setting("adf_first") or o.get("adf_startet_mit") or "fasttag"
    active = db.get_setting("adf_active", "1") == "1"
    return {"start": start, "first": first, "active": active}


# ---------------------------------------------------------------- ADF
def planned_type(d, s=None):
    s = s or adf_settings()
    if not s["active"] or not s["start"]:
        return None
    try:
        start = date.fromisoformat(s["start"])
    except ValueError:
        return None
    if d < start:
        return None
    even = (d - start).days % 2 == 0
    first_fast = s["first"] == "fasttag"
    return "fast" if even == first_fast else "eat"


def day_info(d, s=None, log=None):
    iso = d.isoformat()
    if log is None:
        log = db.q1("SELECT * FROM fasting_log WHERE date=?", (iso,))
    log = log or {}
    t = log.get("day_type") or planned_type(d, s)
    return {"date": iso, "type": t, "overridden": bool(log.get("day_type")),
            "done": log.get("done"), "kcal": log.get("kcal"), "note": log.get("note") or ""}


def fasting_range(frm, to):
    s = adf_settings()
    logs = {r["date"]: r for r in db.q("SELECT * FROM fasting_log WHERE date BETWEEN ? AND ?",
                                       (frm.isoformat(), to.isoformat()))}
    out, d = [], frm
    while d <= to:
        out.append(day_info(d, s, logs.get(d.isoformat(), {})))
        d += timedelta(days=1)
    return out


def fasting_streak():
    """Geschaffte Fasttage am Stück (rückwärts ab gestern/heute)."""
    rows = fasting_range(date.today() - timedelta(days=120), date.today())
    streak = 0
    for r in reversed(rows):
        if r["type"] != "fast":
            continue
        if r["done"] == 1:
            streak += 1
        elif r["date"] == db.today() and r["done"] is None:
            continue  # heute noch offen
        else:
            break
    return streak


# ---------------------------------------------------------------- Training
def trained_on(d):
    return db.q1("SELECT 1 x FROM sessions WHERE finished IS NOT NULL AND substr(started,1,10)=?",
                 (d.isoformat(),)) is not None


def week_count():
    monday = date.today() - timedelta(days=date.today().weekday())
    r = db.q1("SELECT COUNT(*) n FROM sessions WHERE finished IS NOT NULL AND substr(started,1,10)>=?",
              (monday.isoformat(),))
    return r["n"]


def last_values(exercise_id):
    """Werte der letzten abgeschlossenen Einheit dieser Übung (für Vorbelegung)."""
    s = db.q1("""SELECT ss.session_id FROM session_sets ss JOIN sessions s ON s.id=ss.session_id
                 WHERE ss.exercise_id=? AND ss.done=1 AND s.finished IS NOT NULL
                 ORDER BY s.started DESC LIMIT 1""", (exercise_id,))
    if not s:
        return []
    return db.q("""SELECT set_no, reps, weight, duration_s FROM session_sets
                   WHERE session_id=? AND exercise_id=? AND done=1 ORDER BY set_no""",
                (s["session_id"], exercise_id))


def session_detail(sid):
    s = db.q1("SELECT * FROM sessions WHERE id=?", (sid,))
    if not s:
        return None
    sets = db.q("""SELECT ss.*, e.name, e.category, e.image_url, e.image_local, e.knee_safe
                   FROM session_sets ss JOIN exercises e ON e.id=ss.exercise_id
                   WHERE session_id=? ORDER BY ss.position, ss.set_no""", (sid,))
    groups, order = {}, []
    for st in sets:
        key = (st["position"], st["exercise_id"])
        if key not in groups:
            groups[key] = {"exercise_id": st["exercise_id"], "name": st["name"], "category": st["category"],
                           "has_image": bool(st["image_url"] or st["image_local"]),
                           "knee_safe": st["knee_safe"], "position": st["position"], "sets": [],
                           "last": last_values(st["exercise_id"]) if not s["finished"] else []}
            order.append(key)
        groups[key]["sets"].append({k: st[k] for k in ("id", "set_no", "reps", "weight", "duration_s", "done")})
    s["exercises"] = [groups[k] for k in order]
    return s


def plan_detail(pid):
    p = db.q1("SELECT * FROM plans WHERE id=?", (pid,))
    if not p:
        return None
    p["items"] = db.q("""SELECT pi.*, e.name, e.category, e.knee_safe, e.image_url, e.image_local
                         FROM plan_items pi JOIN exercises e ON e.id=pi.exercise_id
                         WHERE plan_id=? ORDER BY position""", (pid,))
    for it in p["items"]:
        url, local = it.pop("image_url"), it.pop("image_local")
        it["has_image"] = bool(url or local)
    return p


def save_plan_items(pid, items):
    db.ex("DELETE FROM plan_items WHERE plan_id=?", (pid,))
    for i, it in enumerate(items):
        db.ex("""INSERT INTO plan_items(plan_id,exercise_id,position,sets,reps,weight,duration_s,rest_s,note)
                 VALUES(?,?,?,?,?,?,?,?,?)""",
              (pid, int(it["exercise_id"]), i, int(it.get("sets") or 3), it.get("reps"), it.get("weight"),
               it.get("duration_s"), it.get("rest_s") or 60, it.get("note") or ""))


def find_exercise(name):
    n = name.strip()
    r = db.q1("SELECT id FROM exercises WHERE lower(name)=lower(?) ORDER BY custom DESC LIMIT 1", (n,))
    if r:
        return r["id"], False
    r = db.q1("SELECT id FROM exercises WHERE lower(name) LIKE lower(?) ORDER BY length(name) LIMIT 1",
              (f"%{n}%",))
    if r:
        return r["id"], False
    return None, False


def import_plans(data):
    """Pläne aus JSON (z. B. vom KI-Coach) übernehmen. Unbekannte Übungen werden als eigene angelegt."""
    report = {"plans": 0, "created_exercises": [], "matched": []}
    for p in data.get("plans", []):
        pid = db.ex("INSERT INTO plans(name,location,notes) VALUES(?,?,?)",
                    (p.get("name") or "Plan", p.get("location") or "Zuhause", p.get("notes") or ""))
        items = []
        for it in p.get("items", []):
            ex_name = it.get("exercise") or ""
            eid, _ = find_exercise(ex_name)
            if eid is None:
                eid = db.ex("""INSERT INTO exercises(name,description,category,muscles,custom,knee_safe)
                               VALUES(?,?,?,?,1,?)""",
                            (ex_name, it.get("description") or "", it.get("category") or "",
                             json.dumps(it.get("muscles") or [], ensure_ascii=False), it.get("knee_safe")))
                report["created_exercises"].append(ex_name)
            else:
                report["matched"].append(ex_name)
                if it.get("knee_safe") is not None:
                    db.ex("UPDATE exercises SET knee_safe=? WHERE id=?", (1 if it["knee_safe"] else 0, eid))
            items.append({**it, "exercise_id": eid})
        save_plan_items(pid, items)
        report["plans"] += 1
    return report


def history(exercise_id):
    rows = db.q("""SELECT substr(s.started,1,10) day, MAX(ss.weight) max_weight, SUM(ss.reps) total_reps,
                   SUM(COALESCE(ss.weight,0)*COALESCE(ss.reps,0)) volume, COUNT(*) sets
                   FROM session_sets ss JOIN sessions s ON s.id=ss.session_id
                   WHERE ss.exercise_id=? AND ss.done=1 AND s.finished IS NOT NULL
                   GROUP BY s.id ORDER BY s.started""", (exercise_id,))
    return rows


# ---------------------------------------------------------------- HA-Sensoren
def push_sensors():
    if not options().get("ha_sensoren", True):
        return
    token = os.environ.get("SUPERVISOR_TOKEN")
    if not token:
        return
    t = day_info(date.today())["type"]
    states = {
        "sensor.fitness_training_heute": ("ja" if trained_on(date.today()) else "nein",
                                          {"friendly_name": "Training heute", "icon": "mdi:dumbbell"}),
        "sensor.fitness_trainings_woche": (week_count(), {"friendly_name": "Trainings diese Woche",
                                                          "icon": "mdi:calendar-week",
                                                          "state_class": "measurement"}),
        "sensor.fitness_tagtyp": ({"fast": "Fasttag", "eat": "Esstag"}.get(t, "aus"),
                                  {"friendly_name": "Tagtyp", "icon": "mdi:silverware-variant"}),
    }
    for entity, (state, attrs) in states.items():
        try:
            req = urllib.request.Request(
                f"http://supervisor/core/api/states/{entity}",
                data=json.dumps({"state": state, "attributes": attrs}).encode(),
                headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                method="POST")
            urllib.request.urlopen(req, timeout=10).close()
        except Exception as e:  # noqa: BLE001
            print("HA-Sensor fehlgeschlagen:", entity, e)


def push_async():
    threading.Thread(target=push_sensors, daemon=True).start()


def sensor_loop():
    while True:
        push_sensors()
        time.sleep(600)


# ---------------------------------------------------------------- HTTP
ROUTES = []


def route(method, pattern):
    def deco(fn):
        ROUTES.append((method, re.compile("^" + pattern + "$"), fn))
        return fn
    return deco


class Err(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code = code


def need(cond, msg="Nicht gefunden", code=404):
    if not cond:
        raise Err(code, msg)


@route("GET", r"api/today")
def api_today(h, m):
    today = date.today()
    active = db.q1("SELECT id, name FROM sessions WHERE finished IS NULL ORDER BY started DESC LIMIT 1")
    last_body = db.q1("SELECT * FROM body ORDER BY date DESC, id DESC LIMIT 1")
    return {
        "date": today.isoformat(),
        "day": day_info(today),
        "next": fasting_range(today + timedelta(days=1), today + timedelta(days=6)),
        "trained_today": trained_on(today),
        "week_count": week_count(),
        "fast_streak": fasting_streak(),
        "active_session": active,
        "last_body": last_body,
        "exercise_count": db.q1("SELECT COUNT(*) n FROM exercises")["n"],
        "adf": adf_settings(),
    }


# --- Übungen
@route("GET", r"api/exercises")
def api_exercises(h, m):
    qs = h.qs
    where, args = ["1=1"], []
    if qs.get("q"):
        where.append("lower(name) LIKE lower(?)")
        args.append(f"%{qs['q']}%")
    if qs.get("muscle"):
        where.append("(muscles LIKE ? OR muscles_secondary LIKE ?)")
        args += [f'%"{qs["muscle"]}"%'] * 2
    if qs.get("category"):
        where.append("category=?")
        args.append(qs["category"])
    if qs.get("knee") == "1":
        where.append("knee_safe=1")
    if qs.get("fav") == "1":
        where.append("favorite=1")
    if qs.get("kat") == "1":
        where.append("katalog!=''")
    if qs.get("images") == "1":
        where.append("(image_url!='' OR image_local!='')")
    rows = db.q(f"""SELECT * FROM exercises WHERE {' AND '.join(where)}
                    ORDER BY favorite DESC, (katalog!='') DESC, knee_safe DESC, custom DESC, name LIMIT 300""", args)
    return [db.exercise_row(r) for r in rows]


@route("GET", r"api/exercises/filters")
def api_filters(h, m):
    muscles = set()
    for r in db.q("SELECT muscles, muscles_secondary FROM exercises"):
        for k in ("muscles", "muscles_secondary"):
            try:
                muscles.update(json.loads(r[k] or "[]"))
            except ValueError:
                pass
    cats = [r["category"] for r in db.q("SELECT DISTINCT category FROM exercises WHERE category!='' ORDER BY 1")]
    return {"muscles": sorted(x for x in muscles if x), "categories": cats}


@route("GET", r"api/exercises/(\d+)")
def api_exercise(h, m):
    r = db.exercise_row(db.q1("SELECT * FROM exercises WHERE id=?", (int(m[1]),)))
    need(r)
    r["history"] = history(r["id"])
    return r


@route("POST", r"api/exercises")
def api_exercise_new(h, m):
    b = h.body
    need(b.get("name"), "Name fehlt", 400)
    eid = db.ex("""INSERT INTO exercises(name,description,category,muscles,equipment,knee_safe,custom,notes)
                   VALUES(?,?,?,?,?,?,1,?)""",
                (b["name"], b.get("description", ""), b.get("category", ""),
                 json.dumps(b.get("muscles") or [], ensure_ascii=False),
                 json.dumps(b.get("equipment") or [], ensure_ascii=False), b.get("knee_safe"), b.get("notes", "")))
    if b.get("image_data"):
        save_image(eid, b["image_data"])
    return {"id": eid}


@route("PATCH", r"api/exercises/(\d+)")
def api_exercise_patch(h, m):
    eid = int(m[1])
    need(db.q1("SELECT id FROM exercises WHERE id=?", (eid,)))
    b = h.body
    if "video_url" in b:
        v = (b["video_url"] or "").strip()
        need(v == "" or re.match(r"^https?://", v), "Bitte einen Link mit https:// eingeben", 400)
        db.ex("UPDATE exercises SET video_url=? WHERE id=?", (v[:500], eid))
    for k in ("name", "description", "category", "notes", "knee_safe", "favorite"):
        if k in b:
            db.ex(f"UPDATE exercises SET {k}=? WHERE id=?", (b[k], eid))
    for k in ("muscles", "equipment"):
        if k in b:
            db.ex(f"UPDATE exercises SET {k}=? WHERE id=?", (json.dumps(b[k], ensure_ascii=False), eid))
    if b.get("image_data"):
        save_image(eid, b["image_data"])
    return {"ok": True}


def save_image(eid, data_url):
    mt = re.match(r"data:image/(png|jpe?g|webp|gif);base64,(.*)$", data_url, re.S)
    need(mt, "Bildformat nicht unterstützt", 400)
    ext = "jpg" if mt[1].startswith("jp") else mt[1]
    raw = base64.b64decode(mt[2])
    need(len(raw) < 5_000_000, "Bild zu groß (max. 5 MB)", 400)
    path = os.path.join(db.IMG_DIR, f"custom_{eid}.{ext}")
    with open(path, "wb") as f:
        f.write(raw)
    db.ex("UPDATE exercises SET image_local=? WHERE id=?", (os.path.basename(path), eid))


@route("POST", r"api/import/wger")
def api_import(h, m):
    return {"started": wger_import.start()}


@route("GET", r"api/import/status")
def api_import_status(h, m):
    return wger_import.status


# --- Pläne
@route("GET", r"api/plans")
def api_plans(h, m):
    return db.q("""SELECT p.*, (SELECT COUNT(*) FROM plan_items WHERE plan_id=p.id) n_items,
                   (SELECT MAX(started) FROM sessions WHERE plan_id=p.id AND finished IS NOT NULL) last_done
                   FROM plans p ORDER BY location, name""")


@route("GET", r"api/plans/(\d+)")
def api_plan(h, m):
    p = plan_detail(int(m[1]))
    need(p)
    return p


@route("POST", r"api/plans")
def api_plan_new(h, m):
    b = h.body
    pid = db.ex("INSERT INTO plans(name,location,notes) VALUES(?,?,?)",
                (b.get("name") or "Neuer Plan", b.get("location") or "Zuhause", b.get("notes") or ""))
    save_plan_items(pid, b.get("items") or [])
    return {"id": pid}


@route("PUT", r"api/plans/(\d+)")
def api_plan_put(h, m):
    pid = int(m[1])
    need(db.q1("SELECT id FROM plans WHERE id=?", (pid,)))
    b = h.body
    db.ex("UPDATE plans SET name=?, location=?, notes=? WHERE id=?",
          (b.get("name") or "Plan", b.get("location") or "Zuhause", b.get("notes") or "", pid))
    if "items" in b:
        save_plan_items(pid, b["items"])
    return {"ok": True}


@route("DELETE", r"api/plans/(\d+)")
def api_plan_del(h, m):
    db.ex("DELETE FROM plans WHERE id=?", (int(m[1]),))
    return {"ok": True}


@route("POST", r"api/plans/import")
def api_plans_import(h, m):
    b = h.body
    if isinstance(b, list):
        b = {"plans": b}
    need(b.get("plans"), "Keine Pläne im JSON gefunden", 400)
    return import_plans(b)


# --- Trainingseinheiten
@route("GET", r"api/sessions")
def api_sessions(h, m):
    return db.q("""SELECT s.*, (SELECT COUNT(*) FROM session_sets WHERE session_id=s.id AND done=1) sets_done,
                   (SELECT SUM(COALESCE(weight,0)*COALESCE(reps,0)) FROM session_sets
                    WHERE session_id=s.id AND done=1) volume
                   FROM sessions s ORDER BY started DESC LIMIT 60""")


@route("POST", r"api/sessions")
def api_session_new(h, m):
    b = h.body
    open_s = db.q1("SELECT id FROM sessions WHERE finished IS NULL")
    if open_s:
        return {"id": open_s["id"], "resumed": True}
    now = datetime.now().isoformat(timespec="seconds")
    plan = plan_detail(int(b["plan_id"])) if b.get("plan_id") else None
    sid = db.ex("INSERT INTO sessions(plan_id,name,location,started) VALUES(?,?,?,?)",
                (plan["id"] if plan else None, plan["name"] if plan else (b.get("name") or "Freies Training"),
                 plan["location"] if plan else (b.get("location") or "Zuhause"), now))
    for it in (plan["items"] if plan else []):
        last = {x["set_no"]: x for x in last_values(it["exercise_id"])}
        for n in range(1, int(it["sets"] or 1) + 1):
            lv = last.get(n, {})
            db.ex("""INSERT INTO session_sets(session_id,exercise_id,position,set_no,reps,weight,duration_s)
                     VALUES(?,?,?,?,?,?,?)""",
                  (sid, it["exercise_id"], it["position"], n,
                   lv.get("reps") or it["reps"], lv.get("weight") if lv.get("weight") is not None else it["weight"],
                   lv.get("duration_s") or it["duration_s"]))
    return {"id": sid}


@route("GET", r"api/sessions/(\d+)")
def api_session(h, m):
    s = session_detail(int(m[1]))
    need(s)
    return s


@route("POST", r"api/sessions/(\d+)/exercise")
def api_session_add_ex(h, m):
    sid = int(m[1])
    b = h.body
    pos = (db.q1("SELECT MAX(position) p FROM session_sets WHERE session_id=?", (sid,))["p"] or 0) + 1
    last = last_values(int(b["exercise_id"]))
    for n in range(1, int(b.get("sets") or 3) + 1):
        lv = last[n - 1] if n - 1 < len(last) else {}
        db.ex("INSERT INTO session_sets(session_id,exercise_id,position,set_no,reps,weight) VALUES(?,?,?,?,?,?)",
              (sid, int(b["exercise_id"]), pos, n, lv.get("reps"), lv.get("weight")))
    return {"ok": True}


@route("POST", r"api/sessions/(\d+)/set")
def api_session_add_set(h, m):
    sid = int(m[1])
    b = h.body
    eid, pos = int(b["exercise_id"]), int(b.get("position") or 0)
    prev = db.q1("""SELECT * FROM session_sets WHERE session_id=? AND exercise_id=? AND position=?
                    ORDER BY set_no DESC LIMIT 1""", (sid, eid, pos)) or {}
    db.ex("""INSERT INTO session_sets(session_id,exercise_id,position,set_no,reps,weight,duration_s)
             VALUES(?,?,?,?,?,?,?)""",
          (sid, eid, pos, (prev.get("set_no") or 0) + 1, prev.get("reps"), prev.get("weight"), prev.get("duration_s")))
    return {"ok": True}


@route("PATCH", r"api/sets/(\d+)")
def api_set_patch(h, m):
    b = h.body
    for k in ("reps", "weight", "duration_s", "done"):
        if k in b:
            db.ex(f"UPDATE session_sets SET {k}=? WHERE id=?", (b[k], int(m[1])))
    return {"ok": True}


@route("DELETE", r"api/sets/(\d+)")
def api_set_del(h, m):
    db.ex("DELETE FROM session_sets WHERE id=?", (int(m[1]),))
    return {"ok": True}


@route("POST", r"api/sessions/(\d+)/finish")
def api_session_finish(h, m):
    sid = int(m[1])
    db.ex("DELETE FROM session_sets WHERE session_id=? AND done=0", (sid,))
    db.ex("UPDATE sessions SET finished=?, note=? WHERE id=?",
          (datetime.now().isoformat(timespec="seconds"), (h.body or {}).get("note", ""), sid))
    push_async()
    return {"ok": True}


@route("DELETE", r"api/sessions/(\d+)")
def api_session_del(h, m):
    db.ex("DELETE FROM sessions WHERE id=?", (int(m[1]),))
    push_async()
    return {"ok": True}


# --- Fasten
@route("GET", r"api/fasting")
def api_fasting(h, m):
    frm = date.fromisoformat(h.qs.get("from") or (date.today() - timedelta(days=14)).isoformat())
    to = date.fromisoformat(h.qs.get("to") or (date.today() + timedelta(days=14)).isoformat())
    need((to - frm).days <= 400, "Zeitraum zu groß", 400)
    return {"days": fasting_range(frm, to), "settings": adf_settings(), "streak": fasting_streak()}


@route("PUT", r"api/fasting/(\d{4}-\d{2}-\d{2})")
def api_fasting_put(h, m):
    d = m[1]
    b = h.body
    cur = db.q1("SELECT * FROM fasting_log WHERE date=?", (d,)) or {}
    vals = {k: b.get(k, cur.get(k)) for k in ("day_type", "done", "kcal", "note")}
    if b.get("reset_type"):
        vals["day_type"] = None
    db.ex("""INSERT INTO fasting_log(date,day_type,done,kcal,note) VALUES(?,?,?,?,?)
             ON CONFLICT(date) DO UPDATE SET day_type=excluded.day_type, done=excluded.done,
             kcal=excluded.kcal, note=excluded.note""",
          (d, vals["day_type"], vals["done"], vals["kcal"], vals["note"] or ""))
    push_async()
    return day_info(date.fromisoformat(d))


@route("PUT", r"api/settings/adf")
def api_adf_settings(h, m):
    b = h.body
    if "start" in b:
        if b["start"]:
            date.fromisoformat(b["start"])
        db.set_setting("adf_start", b["start"] or "")
    if b.get("first") in ("fasttag", "esstag"):
        db.set_setting("adf_first", b["first"])
    if "active" in b:
        db.set_setting("adf_active", "1" if b["active"] else "0")
    push_async()
    return adf_settings()


# --- Körperwerte
@route("GET", r"api/body")
def api_body(h, m):
    return db.q("SELECT * FROM body ORDER BY date, id")


@route("POST", r"api/body")
def api_body_new(h, m):
    b = h.body
    need(b.get("weight") or b.get("waist"), "Gewicht oder Bauchumfang angeben", 400)
    return {"id": db.ex("INSERT INTO body(date,weight,waist,note) VALUES(?,?,?,?)",
                        (b.get("date") or db.today(), b.get("weight"), b.get("waist"), b.get("note") or ""))}


@route("DELETE", r"api/body/(\d+)")
def api_body_del(h, m):
    db.ex("DELETE FROM body WHERE id=?", (int(m[1]),))
    return {"ok": True}


# --- Export (Backup / für den Coach)
@route("GET", r"api/export")
def api_export(h, m):
    out = {}
    for t in ("plans", "plan_items", "sessions", "session_sets", "fasting_log", "body"):
        out[t] = db.q(f"SELECT * FROM {t}")
    out["custom_exercises"] = [db.exercise_row(r) for r in db.q("SELECT * FROM exercises WHERE custom=1")]
    return out


class Handler(BaseHTTPRequestHandler):
    server_version = "Fitness/0.1"

    def log_message(self, fmt, *args):
        if DEV:
            super().log_message(fmt, *args)

    def _allowed(self):
        ip = self.client_address[0]
        return ip == INGRESS_IP or (DEV and ip in ("127.0.0.1", "::1"))

    def _send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False, default=str).encode()
        elif isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _handle(self, method):
        if not self._allowed():
            return self._send(403, {"error": "Nur über Home Assistant erreichbar"})
        url = urlparse(self.path)
        path = url.path.lstrip("/")
        self.qs = {k: v[0] for k, v in parse_qs(url.query).items()}
        try:
            if method == "GET" and not path.startswith("api/"):
                return self._static(path)
            n = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(n) if n else b""
            self.body = json.loads(raw) if raw else {}
            for mth, rx, fn in ROUTES:
                mt = rx.match(path)
                if mth == method and mt:
                    return self._send(200, fn(self, mt))
            self._send(404, {"error": "Unbekannter Pfad"})
        except Err as e:
            self._send(e.code, {"error": str(e)})
        except (ValueError, KeyError, TypeError) as e:
            self._send(400, {"error": f"Ungültige Eingabe: {e}"})
        except Exception as e:  # noqa: BLE001
            print("Fehler:", repr(e))
            self._send(500, {"error": "Interner Fehler"})

    def _static(self, path):
        mt = re.match(r"^img/(\d+)(?:/(\d+))?$", path)
        if mt:
            n = int(mt[2] or 0)
            return self._image_n(int(mt[1]), n)
        if path in ("", "index.html"):
            path = "index.html"
        full = os.path.realpath(os.path.join(STATIC, path))
        if not full.startswith(os.path.realpath(STATIC)) or not os.path.isfile(full):
            return self._send(404, "Nicht gefunden", "text/plain; charset=utf-8")
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript",):
            ctype += "; charset=utf-8"
        with open(full, "rb") as f:
            self._send(200, f.read(), ctype, {"Cache-Control": "no-cache"})

    def _image(self, eid):
        e = db.q1("SELECT id, wger_id, image_url, image_local FROM exercises WHERE id=?", (eid,))
        if not e:
            return self._send(404, "Kein Bild", "text/plain")
        local = e["image_local"]
        if not local and e["image_url"]:
            url = e["image_url"]
            if url.startswith("/"):
                url = wger_import.WGER + url
            ext = os.path.splitext(urlparse(url).path)[1].lower() or ".png"
            local = f"wger_{e['wger_id']}{ext}"
            try:
                wger_import.fetch_image(url, os.path.join(db.IMG_DIR, local))
                db.ex("UPDATE exercises SET image_local=? WHERE id=?", (local, eid))
            except Exception as ex_:  # noqa: BLE001
                print("Bild-Download fehlgeschlagen:", url, ex_)
                return self._send(404, "Kein Bild", "text/plain")
        if not local:
            return self._send(404, "Kein Bild", "text/plain")
        path = os.path.join(db.IMG_DIR, os.path.basename(local))
        if not os.path.isfile(path):
            db.ex("UPDATE exercises SET image_local='' WHERE id=?", (eid,))
            return self._send(404, "Kein Bild", "text/plain")
        with open(path, "rb") as f:
            self._send(200, f.read(), mimetypes.guess_type(path)[0] or "image/png",
                       {"Cache-Control": "max-age=604800"})

    def _image_n(self, eid, n):
        """Weitere wger-Bilder (z. B. Endposition) – werden beim ersten Abruf lokal gespeichert."""
        e = db.exercise_row(db.q1("SELECT * FROM exercises WHERE id=?", (eid,)))
        if e and n == 0 and (e["custom"] or e["image_local"] or not e["images"]):
            return self._image(eid)  # eigenes Foto bzw. bisheriges Einzelbild
        if not e or e["custom"] or n >= len(e["images"]):
            return self._send(404, "Kein Bild", "text/plain")
        url = e["images"][n]
        if url.startswith("/"):
            url = wger_import.WGER + url
        ext = os.path.splitext(urlparse(url).path)[1].lower() or ".png"
        path = os.path.join(db.IMG_DIR, "r_" + hashlib.sha1(url.encode()).hexdigest()[:16] + ext)
        if not os.path.isfile(path):
            try:
                wger_import.fetch_image(url, path)
            except Exception as ex_:  # noqa: BLE001
                print("Bild-Download fehlgeschlagen:", url, ex_)
                return self._send(404, "Kein Bild", "text/plain")
        with open(path, "rb") as f:
            self._send(200, f.read(), mimetypes.guess_type(path)[0] or "image/png",
                       {"Cache-Control": "max-age=604800"})

    def do_GET(self):
        self._handle("GET")

    def do_POST(self):
        self._handle("POST")

    def do_PUT(self):
        self._handle("PUT")

    def do_PATCH(self):
        self._handle("PATCH")

    def do_DELETE(self):
        self._handle("DELETE")


def main():
    db.con()
    # Beim ersten Start Übungsdatenbank automatisch holen
    katalog.apply()
    # Beim ersten Start oder nach einem Import-Update (neue Felder) Übungsdatenbank holen
    if not DEV and db.get_setting("wger_import_version") != wger_import.IMPORT_VERSION:
        wger_import.start()
    threading.Thread(target=sensor_loop, daemon=True).start()
    print(f"Fitness-Add-on läuft auf Port {PORT}")
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
