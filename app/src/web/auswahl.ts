const MODELLE = ['3mf', 'stl', 'glb', 'gltf', 'obj', 'zip', 'usdz'];

/** Welche der gewählten Dateien das Modell ist (die anderen sind Farbtabelle und Bilder dazu) */
export function hauptdatei(namen: string[]): number {
  const rang = (n: string) => {
    const i = MODELLE.indexOf(n.split('.').pop()?.toLowerCase() ?? '');
    return i < 0 ? MODELLE.length : i;
  };
  let best = 0;
  for (let i = 1; i < namen.length; i++) if (rang(namen[i]) < rang(namen[best])) best = i;
  return best;
}
