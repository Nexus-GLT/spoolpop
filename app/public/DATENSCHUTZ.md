# Datenschutzerklärung für Spoolpop

*Stand: 18.12.2026 · gilt für Spoolpop ab Version 0.9.15* · [English](PRIVACY.md)

## Kurz gesagt

- Spoolpop läuft komplett auf deinem Rechner und baut **keine einzige Verbindung ins Internet** auf.
- Kein Update-Check, keine Statistik, keine Absturzberichte an einen Server, keine Anmeldung, keine Werbung, keine KI.
- Daten erhalte ich nur, wenn **du** mir selbst etwas schickst.

## 1. Wer ist verantwortlich?

Spoolpop ist ein privates, nicht kommerzielles Hobbyprojekt von:

Christian Thonen  
E-Mail: c@ht66.de  
GitHub: [Nexus-GLT](https://github.com/Nexus-GLT)

## 2. Das Programm selbst

Spoolpop verarbeitet die Dateien, die du öffnest (3MF, STL, OBJ, GLB, glTF, ZIP), nur auf deinem Rechner. Nichts davon wird hochgeladen. Spoolpop liest und schreibt nur Dateien, die du im Dialog auswählst, und seinen eigenen Ordner `Dokumente\Spoolpop`.

**Was Spoolpop auf deinem Rechner speichert:**

| Was | Wo |
|---|---|
| Deine gespeicherten Projekte | wo du es wählst, Vorschlag `Dokumente\Spoolpop` |
| Datei für „In Bambu Studio öffnen“ | `Dokumente\Spoolpop` |
| Automatische Sicherung, solange etwas ungespeichert ist (wird beim normalen Schließen gelöscht) | `Dokumente\Spoolpop\Sicherung` |
| Beispielmodell | `Dokumente\Spoolpop\Beispiel` |
| Fehlerberichte (nur auf Knopfdruck) | `Dokumente\Spoolpop\Fehlerberichte` |
| Einstellungen (Drucker, Modus, Hell/Dunkel usw.) und die Liste „Zuletzt geöffnet“ (Dateipfade) | Programmdaten in deinem Windows-Benutzerprofil |

**Protokoll:** Spoolpop schreibt keine Logdatei. Es merkt sich während der Arbeit die letzten Meldungen und Arbeitsschritte (z. B. „Reparieren · anmalen“), damit ein Fehlerbericht hilfreich ist. Eine Kopie davon bleibt bis zum nächsten Start in den Programmdaten, damit nach einem Absturz etwas übrig ist, und wird dann gelöscht. Ordnerpfade werden dabei auf den Dateinamen gekürzt, getippter Text wird nicht gespeichert.

**Fehlerbericht:** Auf Knopfdruck erstellt Spoolpop eine ZIP-Datei mit Version, letzten Arbeitsschritten und Meldungen, deinem eigenen Text, einem Bildschirmfoto nur des Spoolpop-Fensters, der Originaldatei (bis 25 MB) und, nur wenn du zustimmst, dem bearbeiteten Modell. Die Datei bleibt auf deinem Rechner. Ob und an wen du sie schickst, entscheidest du selbst.

**Andere Programme:** „In Bambu Studio öffnen“ startet Bambu Studio mit der gespeicherten Datei, „Im Ordner zeigen“ öffnet den Windows-Explorer. Für Bambu Studio gelten die Datenschutzregeln von Bambu Lab.

**Windows-Webansicht (WebView2):** Spoolpop zeigt seine Oberfläche mit WebView2 an, einem Bestandteil von Windows. WebView2 wird von Microsoft über Windows aktualisiert. Das liegt außerhalb von Spoolpop und richtet sich nach den Datenschutzregeln von Microsoft.

**Löschen:** Alles oben kannst du jederzeit selbst löschen. Beim Deinstallieren entfernt „App-Daten löschen“ die Einstellungen; den Ordner `Dokumente\Spoolpop` löschst du bei Bedarf von Hand.

## 3. Herunterladen über GitHub

Spoolpop wird ausschließlich über GitHub angeboten (<https://github.com/Nexus-GLT/spoolpop>). Beim Besuch der Seite und beim Herunterladen verarbeitet GitHub Daten wie deine IP-Adresse in eigener Verantwortung. Ich habe darauf keinen Einfluss und erhalte nur zusammengefasste Download-Zahlen ohne Personenbezug. Details: [Datenschutzerklärung von GitHub](https://docs.github.com/de/site-policy/privacy-policies/github-general-privacy-statement).

## 4. Wenn du mir schreibst

**Per E-Mail (c@ht66.de), gern mit einem Fehlerbericht aus Spoolpop:** Ich erhalte dann deine E-Mail-Adresse, deinen Namen (falls angegeben) und den Inhalt deiner Nachricht samt Anhängen.

**Per WhatsApp (Beta-Tester):** Dann verarbeitet zusätzlich WhatsApp (Meta) die Nachricht nach eigenen Regeln. Wenn du das nicht möchtest, nutze bitte E-Mail.

**Über GitHub Issues:** Was du dort schreibst, ist öffentlich sichtbar. Bitte keine privaten Daten in Issues posten.

**Wozu und wie lange:** Ich nutze deine Rückmeldung nur, um dir zu antworten und Spoolpop zu verbessern. Ich gebe sie an niemanden weiter. Nachrichten und angehängte Modelldateien lösche ich, sobald die Sache erledigt ist, spätestens nach 3 Monaten. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO (berechtigtes Interesse, deine Anfrage zu beantworten).

## 5. Links

Spoolpop enthält Links, zum Beispiel zu GitHub. Wenn du einen Link anklickst, öffnet sich dein Webbrowser. Für die aufgerufene Seite gilt dann die Datenschutzerklärung ihres Anbieters.

## 6. Deine Rechte

Du hast das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung, Datenübertragbarkeit und Widerspruch (Art. 15 bis 21 DSGVO). Schreib mir dazu einfach an die oben genannte E-Mail-Adresse. Außerdem kannst du dich bei einer Datenschutz-Aufsichtsbehörde beschweren.

## 7. Änderungen

Wenn Spoolpop neue Funktionen bekommt, die Daten verschicken, passe ich diese Erklärung vorher an und weise im Programm direkt an der Funktion darauf hin. Solche Funktionen sind immer abschaltbar.

