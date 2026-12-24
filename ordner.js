// Ablage wie im Büro: Firma / BuchhaltungJJ / Rechnungen bzw. Rechnungen bar / Kunde.
// Es wird immer zuerst geschaut, ob es den Ordner schon gibt, auch wenn er etwas anders geschrieben ist.
const fs = require('node:fs');
const path = require('node:path');

const STANDARDNAMEN = ['Rechnungen', 'Rechnungen bar'];
const unterordner = (o) => { try { return fs.readdirSync(o, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch { return []; } };

// "Buchhaltung27", "Buchhaltung 2027" -> "27"
const jahrVon = (name) => /^buchhaltung[\s_-]*(?:20)?(\d\d)$/i.exec(name)?.[1];
// Jahresordner oder etwas darunter statt "Firma" ausgewählt: gemeint ist der Ordner über dem Jahr
function wurzelVon(ablage) {
  for (let o = ablage; path.dirname(o) !== o; o = path.dirname(o)) if (jahrVon(path.basename(o))) return path.dirname(o);
  return ablage;
}

// "Muster, Max" = "Max MUSTER"
const vergleich = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').split(/[^\p{L}\p{N}]+/u).filter(Boolean).sort().join(' ');
const vorhanden = (o, name) => { const namen = unterordner(o); return namen.find((n) => n === name) ?? namen.find((n) => vergleich(n) === vergleich(name)); };

// macht aus einem Namen einen unter Windows erlaubten Ordnernamen
const erlaubt = (s) => { const n = String(s).replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).replace(/[. ]+$/, ''); return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n) ? `${n}_` : n; };

function erkenne(jahresordner, bar) {
  const istBar = (n) => /(^|[^\p{L}])bar|bar$/iu.test(n);
  const namen = unterordner(jahresordner).filter((n) => (bar ? istBar(n) : /rechnung|normal/i.test(n) && !istBar(n)) && !/eingang|mahn|liefer|storno/i.test(n));
  return namen.find((n) => /^(rechnungen|normal)$|ausgang/i.test(n)) ?? namen[0];
}

const jahre = (wurzel) => unterordner(wurzel).filter(jahrVon).sort((a, b) => jahrVon(b) - jahrVon(a));

const jahresordner = (wurzel, jj) => unterordner(wurzel).find((n) => jahrVon(n) === jj) ?? `Buchhaltung${jj}`;
// Jahr aus dem Pfad einer abgelegten Rechnung
const jahrAus = (datei) => datei.split(/[\\/]/).map(jahrVon).find(Boolean);

// Name des Rechnungsordners: eingestellt, sonst wie im selben Jahr, sonst wie im letzten Jahr davor
function rechnungsordner(jahresordner, bar, { eingestellt, vorbild }) {
  if (eingestellt) return vorhanden(jahresordner, eingestellt) ?? eingestellt;
  return erkenne(jahresordner, bar) ?? jahre(vorbild).map((j) => erkenne(path.join(vorbild, j), bar)).find(Boolean) ?? STANDARDNAMEN[bar];
}

// wohin eine Rechnung gehört; legt noch nichts an
function ziel(wurzel, { jj, bar, kunde }, opt) {
  const jahr = path.join(wurzel, jahresordner(wurzel, jj));
  const ordner = path.join(jahr, rechnungsordner(jahr, bar, opt));
  if (!kunde) return ordner;
  const name = erlaubt(kunde) || 'Ohne Namen';
  return path.join(ordner, vorhanden(ordner, name) ?? name);
}

// alle Ordner, in denen Rechnungen des Tools liegen können (auch die Jahresordner 2026, 2027 früherer Versionen)
function suchorte(wurzel, eingestellt) {
  const orte = [wurzel, ...unterordner(wurzel).filter((n) => /^\d{4}$/.test(n)).map((n) => path.join(wurzel, n))];
  for (const j of jahre(wurzel).map((n) => path.join(wurzel, n))) {
    const namen = new Set([0, 1].flatMap((bar) => [erkenne(j, bar), eingestellt[bar] && vorhanden(j, eingestellt[bar])]).filter(Boolean));
    for (const n of namen) orte.push(path.join(j, n), ...unterordner(path.join(j, n)).map((k) => path.join(j, n, k)));
  }
  return orte;
}

module.exports = { ziel, suchorte, wurzelVon, erlaubt, jahresordner, jahrAus, jahreIn: (wurzel) => jahre(wurzel).map(jahrVon) };
