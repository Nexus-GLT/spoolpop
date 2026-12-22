// Verbindung zum KI-Teil im Rechenkern (nur im Bau mit KI). Der Schlüssel bleibt dort.

import type { ClaudeAntwort } from './gespraech.ts';

/** eigen = eigener Claude-Schlüssel, relais = Spoolpop-Guthaben über das KI-Relais */
export type KiWeg = 'eigen' | 'relais';

export interface KiEinstellungen {
  modell: string;
  deckel_monat_ct: number;
  deckel_auftrag_ct: number;
  weg: KiWeg;
  relais_adresse: string;
}

export interface KiStatus {
  claude: boolean;
  fal: boolean;
  relais: boolean;
  einstellungen: KiEinstellungen;
  monat_ct: number;
  modelle: [string, string][];
}

async function rufen<T>(befehl: string, args: Record<string, unknown> = {}): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(befehl, args);
}

export const kiStatus = () => rufen<KiStatus>('ki_status');
export const schluesselSetzen = (dienst: 'claude' | 'fal' | 'relais', schluessel: string) => rufen<void>('ki_schluessel_setzen', { dienst, schluessel });
export const kiEinstellen = (einstellungen: KiEinstellungen) => rufen<KiEinstellungen>('ki_einstellen', { einstellungen });
export const claudeRufen = (anfrage: Record<string, unknown>, auftragCt: number) => rufen<ClaudeAntwort>('ki_claude', { anfrage, auftragCt });
export const ansichtenSpeichern = (name: string, bilder: [string, string][]) => rufen<string>('ki_ansichten_speichern', { name, bilder });
