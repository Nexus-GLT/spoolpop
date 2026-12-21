# Testinstaller bauen (für Claude-Sitzungen und Christian)

Seit 21.12.2026 (Christians Entscheidung): Spoolpop-Testinstaller werden **hier** gebaut, nicht mehr in
`werkstatt-apps`. Öffentliche Repos kosten keine Actions-Minuten. Dafür ist alles, was hier landet, sofort öffentlich.

## Ablauf

1. **Entwickeln** wie bisher in `werkstatt-apps/farb-werkstatt/` (dort baut GitHub nichts mehr von selbst,
   der Workflow `farb-werkstatt.yml` läuft nur noch auf Knopfdruck).
2. **Stand holen:** im geklonten `spoolpop`-Repo auf einem eigenen Branch
   `werkzeuge/stand-holen.sh <pfad>/werkstatt-apps/farb-werkstatt`
   Das Skript prüft mit Gitleaks auf Schlüssel, kopiert `app/` sowie Datenschutz-, Privacy- und Lizenz-Dateien
   und das Entwicklungs-Tagebuch (ohne private claude.ai-Links).
3. **Prüfen und hochladen:** `git status` ansehen, committen, auf einen Branch `claude/…` oder `test/…` pushen.
4. **Installer holen:** Actions → Lauf „Spoolpop bauen“ des Branches → unten „Artifacts“:
   `Spoolpop-Installer-<version>` und, wenn der Stand den KI-Zusatz hat, `Spoolpop-KI-Installer-<version>`
   (7 Tage aufbewahrt). Ein Release entsteht dabei **nicht**.
5. **Übernehmen:** Ist der Stand abgenommen, per Pull Request nach `main`. Eine Vorabversion entsteht erst über
   Actions → „Run workflow“ mit Etikett (macht Christian).

## Wichtig

- Artefakte öffentlicher Repos kann jeder angemeldete GitHub-Nutzer herunterladen, auch den KI-Testinstaller.
  Schlüssel stecken nie im Installer (der KI-Schlüssel kommt beim Nutzer in den Windows-Schlüsselbund).
- Keine Personendaten, Testmodelle von Freunden oder Fotos ins Repo.
