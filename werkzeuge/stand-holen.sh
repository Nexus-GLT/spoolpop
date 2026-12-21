#!/usr/bin/env bash
# Holt einen Spoolpop-Stand aus werkstatt-apps (Ordner farb-werkstatt/) in dieses Repo.
#
#   werkzeuge/stand-holen.sh <pfad/zu/werkstatt-apps/farb-werkstatt>
#
# Danach: prüfen (git status), committen und auf einen Branch test/<name> oder claude/<name> pushen.
# Der Push baut den Testinstaller in GitHub Actions (öffentliches Repo = keine bezahlten Minuten).
# Was hier liegt, ist sofort öffentlich sichtbar. Deshalb prüft Gitleaks vor dem Kopieren auf Schlüssel.
set -euo pipefail

quelle="${1:?Pfad zu werkstatt-apps/farb-werkstatt fehlt}"
quelle="$(cd "$quelle" && pwd)"
ziel="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$quelle/app/src-tauri/tauri.conf.json" ] || { echo "Kein Spoolpop-Ordner: $quelle" >&2; exit 1; }

if command -v gitleaks >/dev/null; then
  gitleaks dir --redact --no-banner "$quelle"
else
  echo "Hinweis: gitleaks nicht installiert – die Prüfung läuft dann erst in GitHub Actions." >&2
fi

# Programm: alles aus app/, ohne Bau-Reste. app/deny.toml gehört nur zu diesem Repo und bleibt.
# (ohne rsync, das fehlt in manchen Umgebungen): erst alte Dateien weg, dann neu kopieren.
find "$ziel/app" -mindepth 1 -maxdepth 1 \
  ! -name target ! -name node_modules ! -name dist ! -name deny.toml -exec rm -rf {} +
(cd "$quelle/app" && find . -mindepth 1 -maxdepth 1 ! -name target ! -name node_modules ! -name dist \
  -exec cp -a {} "$ziel/app/" \;)

# Texte für Nutzer liegen hier im Hauptordner (die Tests lesen sie über ../).
for d in DATENSCHUTZ.md PRIVACY.md THIRD-PARTY-NOTICES.md; do
  [ -f "$quelle/$d" ] && cp "$quelle/$d" "$ziel/$d"
done

# Entwicklungs-Tagebuch: README aus werkstatt-apps, ohne Links auf private claude.ai-Seiten.
sed -E 's#https://claude\.ai/[^ )]*#(interner Link entfernt)#g; s#^Konzept: \(interner Link entfernt\)#Entwicklungs-Tagebuch: was in welcher Version dazukam (Deutsch). Für Nutzer siehe [README](../README.md).#' \
  "$quelle/README.md" > "$ziel/docs/ENTWICKLUNG.md"

version=$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['version'])" "$ziel/app/src-tauri/tauri.conf.json")
echo "Stand $version geholt. Nächster Schritt: git status prüfen, committen, auf test/<name> oder claude/<name> pushen."
