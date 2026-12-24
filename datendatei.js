// Datendatei: Firmendaten, Logos und Kundenstamm in einer Datei. Das Programm selbst enthält nichts davon.
const zlib = require('node:zlib');

const FORMAT = 'rechnungstool-daten';
const FIRMENFELDER = ['name', 'anschrift', 'telefon', 'mobil', 'email', 'uid', 'iban', 'bic', 'steuernummer', 'gerichtsstand'];
const BILDER = ['logo.png', 'logo-grau.png', 'meisterbetrieb.png', 'meisterbetrieb-grau.png'];
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

/** bilder: { 'logo.png': Buffer, ... } */
const packe = ({ firma, bilder, kunden }) => zlib.gzipSync(JSON.stringify({ format: FORMAT, firma, kunden,
  bilder: Object.fromEntries(BILDER.map((b) => [b, bilder[b].toString('base64')])) }));

// Wirft einen Fehler, wenn etwas fehlt: lieber gar nicht einlesen als halb
function entpacke(datei, kundenfelder) {
  const d = JSON.parse(zlib.gunzipSync(datei, { maxOutputLength: 100e6 }));
  if (d.format !== FORMAT) throw new Error('anderes Format');
  const firma = Object.fromEntries(FIRMENFELDER.map((f) => [f, String(d.firma[f] ?? '')]));
  if (!firma.name || !firma.iban) throw new Error('Firmendaten unvollständig');
  const bilder = Object.fromEntries(BILDER.map((b) => [b, Buffer.from(d.bilder[b], 'base64')]));
  if (Object.values(bilder).some((b) => !b.subarray(0, 4).equals(PNG))) throw new Error('kein Bild');
  const kunden = d.kunden.map((k) => ['nr', ...kundenfelder].map((f) => String(k[f] ?? '')));
  return { firma, bilder, kunden };
}

module.exports = { packe, entpacke, FIRMENFELDER, BILDER };
