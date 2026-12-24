// Packt Firmendaten, Logos und den aktuellen Kundenstamm aus daten/ in die Datei für die Ersteinrichtung.
// Aufruf: node werkzeug/datendatei_erstellen.js [Zieldatei]
const fs = require('node:fs'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { packe, BILDER } = require('../datendatei.js');

const daten = path.join(__dirname, '..', 'daten'), firmenOrdner = path.join(daten, 'firma');
const ziel = path.resolve(process.argv[2] || path.join(__dirname, '..', '..', 'Firmendaten.rechnungsdaten'));
const db = new DatabaseSync(path.join(daten, 'rechnungen.db'), { readOnly: true });
const kunden = db.prepare('SELECT * FROM kunden ORDER BY id').all(); db.close();
fs.writeFileSync(ziel, packe({ kunden, firma: JSON.parse(fs.readFileSync(path.join(firmenOrdner, 'firma.json'), 'utf8')),
  bilder: Object.fromEntries(BILDER.map((b) => [b, fs.readFileSync(path.join(firmenOrdner, b))])) }));
console.log(`${ziel}\n${kunden.length} Fahrzeuge. Enthält Kundendaten: nur per USB-Stick weitergeben, danach dort löschen.`);
