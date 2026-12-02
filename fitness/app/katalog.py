"""Kuratierter Übungskatalog (katalog.json) – überlagert die passenden wger-Übungen.

Wird beim Start und nach jedem wger-Import angewendet. Eigene Einstellungen
(Favorit, Notiz, eigener Video-Link) bleiben erhalten; die Knie-Einstufung wird
nur beim ersten Übernehmen gesetzt und danach nicht mehr überschrieben.
"""
import json
import os

import db

FILE = os.path.join(os.path.dirname(__file__), "katalog.json")
KNEE = {"knieschonend": 1, "meiden": 0}


def load():
    try:
        with open(FILE, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError) as e:
        print("Katalog konnte nicht geladen werden:", e)
        return []


def apply():
    entries = load()
    for k in entries:
        wid = k.get("wger_id")
        row = db.q1("SELECT id, katalog, image_url, knee_safe FROM exercises WHERE wger_id=?", (wid,)) if wid else None
        if row is None:
            row = db.q1("SELECT id, katalog, image_url, knee_safe FROM exercises WHERE custom=0 AND name=?", (k["name"],))
        imgs = [b["url"] for b in k.get("bilder") or [] if b.get("url")]
        lic = "; ".join(sorted({f"{b.get('urheber') or 'unbekannt'} ({b.get('lizenz') or '?'})"
                                for b in k.get("bilder") or []}))
        vals = (k["name"], k.get("category", ""), json.dumps(k.get("muscles") or [], ensure_ascii=False),
                json.dumps(k.get("muscles_secondary") or [], ensure_ascii=False),
                json.dumps(k.get("equipment") or [], ensure_ascii=False),
                json.dumps(imgs), imgs[0] if imgs else "",
                f"Bilder: {lic}" if lic else "", json.dumps(k, ensure_ascii=False))
        if row is None:
            db.ex("""INSERT INTO exercises(name,category,muscles,muscles_secondary,equipment,images,image_url,
                     license,katalog,wger_id,knee_safe) VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                  vals + (wid, KNEE.get(k.get("knie"))))
            continue
        first = not row["katalog"]
        db.ex("""UPDATE exercises SET name=?, category=?, muscles=?, muscles_secondary=?, equipment=?, images=?,
                 image_url=?, license=?, katalog=? WHERE id=?""", vals + (row["id"],))
        if (imgs[0] if imgs else "") != row["image_url"]:
            db.ex("UPDATE exercises SET image_local='' WHERE id=? AND custom=0", (row["id"],))
        if first and row["knee_safe"] is None and k.get("knie") in KNEE:
            db.ex("UPDATE exercises SET knee_safe=? WHERE id=?", (KNEE[k["knie"]], row["id"]))
    print(f"Katalog angewendet: {len(entries)} Übungen")
