"""Sprechtexte für die Vorführungen („Zeig's mir“) mit ElevenLabs einsprechen.

Liest vorfuehrung-texte.json und schreibt je Satz <drehbuch>-<nr>.mp3 in den Zielordner.
Nur Python-Standardbibliothek, läuft unter Windows und Linux.

Der Schlüssel kommt aus der Umgebungsvariable ELEVENLABS_API_KEY und wird nirgends gespeichert
oder ausgegeben. Aufruf:
    python zeigen-stimme-elevenlabs.py <texte.json> <zielordner> <stimmen-id> [--probe] [drehbuch …]

--probe spricht nur je einen Satz von drei Vorführungen ein (zum Anhören, kostet wenige Zeichen).
Vorhandene Dateien werden übersprungen; zum Neusprechen die Datei vorher löschen.
Die Dateien entstehen im Bezahl-Tarif, damit Spoolpop sie verwenden darf.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

MODELL = 'eleven_multilingual_v2'
FORMAT = 'mp3_44100_64'
EINSTELLUNGEN = {'stability': 0.5, 'similarity_boost': 0.75, 'style': 0.15, 'use_speaker_boost': True, 'speed': 1.0}


def sprechen(schluessel, stimme, text, vorher, nachher):
    daten = {
        'text': text,
        'model_id': MODELL,
        'voice_settings': EINSTELLUNGEN,
        'seed': 4711,
    }
    if vorher:
        daten['previous_text'] = vorher
    if nachher:
        daten['next_text'] = nachher
    anfrage = urllib.request.Request(
        f'https://api.elevenlabs.io/v1/text-to-speech/{stimme}?output_format={FORMAT}',
        data=json.dumps(daten).encode('utf-8'),
        headers={'xi-api-key': schluessel, 'Content-Type': 'application/json', 'Accept': 'audio/mpeg'},
        method='POST',
    )
    for versuch in range(4):
        try:
            with urllib.request.urlopen(anfrage, timeout=120) as antwort:
                return antwort.read()
        except urllib.error.HTTPError as e:
            grund = e.read().decode('utf-8', 'replace')[:300]
            if e.code in (429, 500, 502, 503) and versuch < 3:
                time.sleep(5 * (versuch + 1))
                continue
            raise SystemExit(f'Fehler {e.code}: {grund}')
        except urllib.error.URLError as e:
            if versuch < 3:
                time.sleep(5 * (versuch + 1))
                continue
            raise SystemExit(f'Keine Verbindung: {e.reason}')
    raise SystemExit('Abgebrochen nach mehreren Versuchen.')


def main():
    argumente = [a for a in sys.argv[1:] if not a.startswith('--')]
    probe = '--probe' in sys.argv
    if len(argumente) < 3:
        raise SystemExit(__doc__)
    texte_datei, ziel, stimme = argumente[:3]
    nur = set(argumente[3:])
    schluessel = os.environ.get('ELEVENLABS_API_KEY', '').strip()
    if not schluessel:
        raise SystemExit('Umgebungsvariable ELEVENLABS_API_KEY fehlt.')
    with open(texte_datei, encoding='utf-8') as f:
        texte = json.load(f)
    if probe:
        texte = {k: v[:1] for k, v in texte.items() if k in ('ansicht', 'formen', 'teilen')}
        ziel = os.path.join(ziel, 'probe-' + stimme)
    os.makedirs(ziel, exist_ok=True)
    zeichen = 0
    dateien = 0
    for drehbuch, saetze in texte.items():
        if nur and drehbuch not in nur:
            continue
        for nr, text in enumerate(saetze):
            pfad = os.path.join(ziel, f'{drehbuch}-{nr}.mp3')
            if os.path.exists(pfad):
                continue
            vorher = saetze[nr - 1] if nr > 0 else None
            nachher = saetze[nr + 1] if nr + 1 < len(saetze) else None
            ton = sprechen(schluessel, stimme, text, vorher, nachher)
            with open(pfad, 'wb') as f:
                f.write(ton)
            zeichen += len(text)
            dateien += 1
            print(f'{os.path.basename(pfad)} {len(ton)} Bytes', flush=True)
    print(f'Fertig: {dateien} Dateien, {zeichen} Zeichen Text.')


if __name__ == '__main__':
    main()
