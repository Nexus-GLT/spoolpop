// Wo ein waagerechter Schnitt nach dem Klick auf das Teil beginnt

/** Näher als so viele mm an Ober- oder Unterseite bliebe beim Schneiden nur ein Hauch übrig (oder eine Spitze) */
const RAND_ABSTAND = 1;

/**
 * Höhe, in der ein waagerechter Schnitt nach dem Klick beginnt. Wer oben auf das Teil klickt,
 * träfe mit der Ebene genau die Oberseite und könnte nichts abschneiden: dann in der Mitte.
 */
export function schnittStart(z: number, unten: number, oben: number): number {
  const rand = Math.min(RAND_ABSTAND, (oben - unten) / 10);
  return z < unten + rand || z > oben - rand ? (unten + oben) / 2 : z;
}
