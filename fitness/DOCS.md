# Fitness – privater Trainings- und Fasten-Tracker

## Was die App kann
- **Heute:** Fasttag oder Esstag, Fasttag abhaken, Training starten, Gewicht und Bauchumfang eintragen
- **Training:** Pläne für Zuhause, Studio und Unterwegs. Pro Satz Wiederholungen und Gewicht eintragen und abhaken, mit Pausen-Timer. Die Werte vom letzten Mal werden automatisch vorgeschlagen.
- **Übungen:** Übungsdatenbank von wger.de mit Bildern und Zielmuskeln. Jede Übung kannst du als **knieschonend** oder **meiden** markieren, Favoriten setzen, Notizen anlegen und eigene Übungen mit Foto hinzufügen.
- **Fasten:** ADF-Kalender mit Startdatum. Tage lassen sich tauschen (z. B. bei einer Feier) und abhaken, und du siehst deine Quote.
- **Fortschritt:** Diagramme für Gewicht und Bauchumfang, Trainings pro Woche und Fortschritt pro Übung

## Datenschutz
- Das Panel ist **nur für Admins** sichtbar. Normale Benutzer sehen es nicht in der Seitenleiste und können es nicht öffnen.
- Alle Daten liegen in der eigenen Datenbank des Add-ons (`/data/fitness.db`), **nicht** in Home Assistant. Sie tauchen also nicht in Verlauf oder Logbuch auf.
- Die Daten sind im normalen HA-Backup enthalten.

## Optionale Sensoren in Home Assistant
Ist `ha_sensoren` aktiviert, setzt das Add-on diese neutralen Sensoren:

| Sensor | Werte |
|---|---|
| `sensor.fitness_training_heute` | ja / nein |
| `sensor.fitness_trainings_woche` | Anzahl |
| `sensor.fitness_tagtyp` | Fasttag / Esstag / aus |

**Wichtig:** Diese Sensoren *sind* in HA für alle Benutzer sichtbar. Wenn niemand „Fasttag“ sehen soll, schalte `ha_sensoren` aus.

### Beispiel: Erinnerung aufs Handy
```yaml
alias: Fitness – Erinnerung Training
triggers:
  - trigger: time
    at: "19:00:00"
conditions:
  - condition: state
    entity_id: sensor.fitness_training_heute
    state: "nein"
  - condition: time
    weekday: [mon, wed, fri]
actions:
  - action: notify.mobile_app_DEIN_HANDY
    data:
      title: "Training"
      message: "Heute noch 20 Minuten? 💪"
mode: single
```

## Pläne vom KI-Coach importieren
In der App: **⚙︎ → Pläne importieren**, dann das JSON einfügen. Format:

```json
{
  "plans": [
    {
      "name": "Rumpf & Oberkörper A",
      "location": "Zuhause",
      "notes": "Langsam, saubere Technik",
      "items": [
        { "exercise": "Dead Bug", "sets": 3, "reps": 10, "rest_s": 45, "knee_safe": true },
        { "exercise": "Plank", "sets": 3, "duration_s": 30, "rest_s": 45, "knee_safe": true },
        { "exercise": "Kurzhantel Rudern", "sets": 3, "reps": 12, "weight": 10, "knee_safe": true }
      ]
    }
  ]
}
```
- `location`: `Zuhause`, `Studio` oder `Unterwegs`
- Übungen werden über den Namen gesucht. Unbekannte Übungen werden als eigene Übung angelegt, für die du später ein Bild hinzufügen kannst.

## Lizenz der Übungsdaten
Übungstexte und Bilder stammen von [wger.de](https://wger.de) (CC-BY-SA). Die Quelle wird bei jeder Übung angezeigt.
