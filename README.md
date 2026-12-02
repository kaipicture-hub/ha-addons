# Kais Home Assistant Add-ons

## Fitness
Privater Trainings- und Fasten-Tracker, nur für Admins sichtbar. Details in [fitness/DOCS.md](fitness/DOCS.md).

## Installation
1. Lege auf GitHub ein öffentliches Repository `ha-addons` an und lade diesen Ordner hoch.
2. Ersetze in `repository.yaml` und `fitness/config.yaml` den Platzhalter `DEIN-GITHUB-NAME` durch deinen GitHub-Namen.
3. In Home Assistant: **Einstellungen → Add-ons → Add-on-Store → ⋮ (oben rechts) → Repositories** und die Repository-URL eintragen.
4. Im Add-on-Store erscheint jetzt „Fitness“. Installiere es (das dauert beim ersten Mal ein paar Minuten), dann **Starten** und **In Seitenleiste anzeigen** aktivieren.
5. Beim ersten Start lädt das Add-on die Übungsdatenbank von wger.de im Hintergrund.

## Updates
Für ein Update änderst du die Versionsnummer in `fitness/config.yaml` und lädst die Dateien neu hoch. HA zeigt das Update dann an.
