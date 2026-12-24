// Legt die Rechnungsdaten als Kommentar ans Ende des PDFs. Danach folgt noch einmal der Verweis auf das
// Inhaltsverzeichnis, damit das PDF gültig bleibt. So erkennt das Tool seine Rechnungen im Ordner wieder.
const fs = require('node:fs');

const MARKE = '\n%RECHNUNGSTOOL ';

function ergaenze(pdf, daten) {
  const start = [...pdf.subarray(-2048).toString('latin1').matchAll(/startxref\s+(\d+)/g)].at(-1)?.[1];
  if (!start) throw new Error('Unerwarteter Aufbau des PDFs');
  return Buffer.concat([pdf, Buffer.from(`${MARKE}${Buffer.from(JSON.stringify(daten)).toString('base64')}\nstartxref\n${start}\n%%EOF\n`)]);
}

// null, wenn das PDF nicht vom Rechnungstool stammt
function lies(datei) {
  const { size } = fs.statSync(datei);
  const fd = fs.openSync(datei, 'r');
  try {
    const b = Buffer.alloc(Math.min(size, 524288)); // die Daten stehen am Ende, fremde PDFs müssen nicht ganz gelesen werden
    fs.readSync(fd, b, 0, b.length, size - b.length);
    const i = b.lastIndexOf(MARKE);
    if (i < 0) return null;
    try { return JSON.parse(Buffer.from(b.subarray(i + MARKE.length, b.indexOf('\n', i + 1)).toString('latin1'), 'base64').toString('utf8')); } catch { return null; }
  } finally { fs.closeSync(fd); }
}

module.exports = { ergaenze, lies };
