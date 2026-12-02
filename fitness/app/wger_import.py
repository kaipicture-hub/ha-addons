"""Import der offenen Übungsdatenbank von wger.de (Lizenz: CC-BY-SA, Quelle wird in der App angezeigt).

Der Parser ist bewusst tolerant geschrieben, weil wger die Feldnamen über die Versionen
leicht geändert hat (z. B. 'translations' statt 'exercises').
"""
import html
import json
import re
import threading
import urllib.request

import db

WGER = "https://wger.de"
LANG_DE, LANG_EN = 1, 2
# Erhöhen, wenn der Import neue Felder liefert – dann wird beim Start neu importiert
IMPORT_VERSION = "2"

status = {"running": False, "done": 0, "total": 0, "error": "", "finished": False}

MUSCLE_DE = {
    "biceps": "Bizeps", "triceps": "Trizeps", "chest": "Brust", "shoulders": "Schultern",
    "abs": "Bauch", "obliques": "Seitliche Bauchmuskeln", "lats": "Latissimus",
    "glutes": "Gesäß", "hamstrings": "Beinbeuger", "quads": "Oberschenkel vorne",
    "calves": "Waden", "soleus": "Waden (Soleus)", "trapezius": "Trapez",
    "lower back": "Unterer Rücken", "serratus anterior": "Sägemuskel", "brachialis": "Oberarm (Brachialis)",
}
MUSCLE_LATIN = {
    "biceps brachii": "Bizeps", "triceps brachii": "Trizeps", "pectoralis major": "Brust",
    "anterior deltoid": "Schultern", "deltoid": "Schultern", "rectus abdominis": "Bauch",
    "obliquus externus abdominis": "Seitliche Bauchmuskeln", "latissimus dorsi": "Latissimus",
    "gluteus maximus": "Gesäß", "biceps femoris": "Beinbeuger", "quadriceps femoris": "Oberschenkel vorne",
    "gastrocnemius": "Waden", "soleus": "Waden (Soleus)", "trapezius": "Trapez",
    "erector spinae": "Unterer Rücken", "serratus anterior": "Sägemuskel", "brachialis": "Oberarm (Brachialis)",
}
CATEGORY_DE = {
    "abs": "Bauch", "arms": "Arme", "back": "Rücken", "calves": "Waden", "cardio": "Cardio",
    "chest": "Brust", "legs": "Beine", "shoulders": "Schultern",
}
EQUIP_DE = {
    "barbell": "Langhantel", "dumbbell": "Kurzhantel", "kettlebell": "Kettlebell",
    "bench": "Bank", "incline bench": "Schrägbank", "pull-up bar": "Klimmzugstange",
    "sz-bar": "SZ-Stange", "swiss ball": "Gymnastikball", "gym mat": "Matte",
    "none (bodyweight exercise)": "Körpergewicht", "resistance band": "Widerstandsband",
}


def _get(url):
    req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "ha-fitness-addon"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def _lang_id(t):
    lang = t.get("language")
    if isinstance(lang, dict):
        return lang.get("id")
    return lang


def _strip(s):
    s = re.sub(r"<\s*(br|/p|/li)\s*/?>", "\n", s or "", flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    return re.sub(r"\n{3,}", "\n\n", html.unescape(s)).strip()


def _muscle(m):
    en = (m.get("name_en") or "").strip().lower()
    latin = (m.get("name") or "").strip().lower()
    return MUSCLE_DE.get(en) or MUSCLE_LATIN.get(latin) or (m.get("name_en") or m.get("name") or "").strip()


def _parse(item):
    translations = item.get("translations") or item.get("exercises") or []
    de = next((t for t in translations if _lang_id(t) == LANG_DE), None)
    en = next((t for t in translations if _lang_id(t) == LANG_EN), None)
    t = de or en
    if not t or not t.get("name"):
        return None
    cat = item.get("category") or {}
    cat_name = cat.get("name", "") if isinstance(cat, dict) else ""
    images = item.get("images") or []
    main = next((i for i in images if i.get("is_main")), images[0] if images else None)
    # Hauptbild zuerst, danach die übrigen (meist Start- und Endposition)
    ordered = ([main] if main else []) + [i for i in images if i is not main]
    image_urls = [i.get("image") for i in ordered if isinstance(i, dict) and i.get("image")]
    videos = [v.get("video") for v in item.get("videos") or [] if isinstance(v, dict) and v.get("video")]
    lic = item.get("license") or {}
    lic_txt = lic.get("short_name", "") if isinstance(lic, dict) else ""
    author = item.get("license_author") or (t.get("license_author") if t else "") or ""
    equipment = []
    for e in item.get("equipment") or []:
        n = (e.get("name") if isinstance(e, dict) else "") or ""
        equipment.append(EQUIP_DE.get(n.lower(), n))
    return {
        "wger_id": item.get("id"),
        "name": t["name"].strip(),
        "description": _strip(t.get("description", "")),
        "category": CATEGORY_DE.get(cat_name.lower(), cat_name),
        "muscles": [_muscle(m) for m in item.get("muscles") or [] if isinstance(m, dict)],
        "muscles_secondary": [_muscle(m) for m in item.get("muscles_secondary") or [] if isinstance(m, dict)],
        "equipment": [e for e in equipment if e],
        "image_url": (main or {}).get("image", "") or "",
        "images": image_urls,
        "wger_video": videos[0] if videos else "",
        "license": f"wger.de, {lic_txt or 'CC-BY-SA'}" + (f", {author}" if author else ""),
    }


def run_import():
    status.update(running=True, done=0, total=0, error="", finished=False)
    try:
        url = f"{WGER}/api/v2/exerciseinfo/?limit=100&offset=0"
        while url:
            page = _get(url)
            status["total"] = page.get("count", 0)
            for item in page.get("results", []):
                status["done"] += 1
                p = _parse(item)
                if not p:
                    continue
                # Eigene Einträge (knieschonend, Favorit, Notizen) bleiben beim Update erhalten
                db.ex(
                    """INSERT INTO exercises(wger_id,name,description,category,muscles,muscles_secondary,
                       equipment,image_url,images,wger_video,license) VALUES(?,?,?,?,?,?,?,?,?,?,?)
                       ON CONFLICT(wger_id) DO UPDATE SET name=excluded.name, description=excluded.description,
                       category=excluded.category, muscles=excluded.muscles,
                       muscles_secondary=excluded.muscles_secondary, equipment=excluded.equipment,
                       image_url=excluded.image_url, images=excluded.images,
                       wger_video=excluded.wger_video, license=excluded.license""",
                    (p["wger_id"], p["name"], p["description"], p["category"],
                     json.dumps(p["muscles"], ensure_ascii=False),
                     json.dumps(p["muscles_secondary"], ensure_ascii=False),
                     json.dumps(p["equipment"], ensure_ascii=False), p["image_url"],
                     json.dumps(p["images"]), p["wger_video"], p["license"]))
            url = page.get("next")
        db.set_setting("wger_imported", db.today())
        db.set_setting("wger_import_version", IMPORT_VERSION)
        import katalog  # Katalog nach dem Import erneut drüberlegen (wger überschreibt Name/Bilder)
        katalog.apply()
    except Exception as e:  # noqa: BLE001 – Fehler wird in der App angezeigt
        status["error"] = str(e)
    finally:
        status.update(running=False, finished=True)


def start():
    if status["running"]:
        return False
    threading.Thread(target=run_import, daemon=True).start()
    return True


def fetch_image(url, path):
    req = urllib.request.Request(url, headers={"User-Agent": "ha-fitness-addon"})
    with urllib.request.urlopen(req, timeout=20) as r, open(path, "wb") as f:
        f.write(r.read())
