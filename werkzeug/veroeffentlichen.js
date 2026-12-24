// Neue Version veröffentlichen. Läuft auf dem Entwicklungsrechner, braucht git und die angemeldete GitHub-CLI (gh).
//   node werkzeug/veroeffentlichen.js pruefen                    zeigt, was öffentlich wird, und sucht darin nach Firmen- und Kundendaten
//   node werkzeug/veroeffentlichen.js einrichten NAME/PROJEKT    einmalig: Schlüssel erzeugen, Adressen eintragen (geht nicht online)
//   node werkzeug/veroeffentlichen.js 1.0.1 "Neu: ..."           prüfen, bauen lassen, signieren, veröffentlichen
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { signiere, SETUP } = require('../update.js');

const wurzel = path.join(__dirname, '..'), daten = path.join(wurzel, 'daten');
const SCHLUESSEL = path.join(os.homedir(), '.config', 'rechnungstool', 'schluessel.pem'); // nur hier, nie im Projekt
const programmDatei = path.join(wurzel, 'programm.json');
const programm = () => JSON.parse(fs.readFileSync(programmDatei, 'utf8'));
const schreibe = (p) => fs.writeFileSync(programmDatei, `${JSON.stringify(p, null, 2)}\n`);
const los = (befehl, argumente) => execFileSync(befehl, argumente, { cwd: wurzel, stdio: 'inherit' });
const lies = (befehl, argumente) => execFileSync(befehl, argumente, { cwd: wurzel, encoding: 'utf8' }).trim();
const stopp = (text) => { console.error(text); process.exit(1); };

const oeffentlich = () => (fs.existsSync(path.join(wurzel, '.git'))
  ? lies('git', ['ls-files', '-co', '--exclude-standard', '-z']).split('\0').filter((d) => d && fs.existsSync(path.join(wurzel, d)))
  : fs.readdirSync(wurzel, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(wurzel, path.join(e.parentPath, e.name)))
    .filter((d) => !/^(daten|ausgabe)\/|\.rechnungsdaten$|(^|\/)\.DS_Store$/.test(d))).sort();

function pruefe() {
  const einfach = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const hash = (d) => crypto.createHash('sha256').update(fs.readFileSync(d)).digest('hex');
  const firma = JSON.parse(fs.readFileSync(path.join(daten, 'firma', 'firma.json'), 'utf8'));
  const bilder = fs.readdirSync(path.join(daten, 'firma')).map((b) => hash(path.join(daten, 'firma', b)));
  const db = new DatabaseSync(path.join(daten, 'rechnungen.db'), { readOnly: true });
  const kunden = db.prepare('SELECT name, adresse, kennzeichen, fahrgestellnr FROM kunden').all().flatMap((k) => Object.values(k)); db.close();
  const firmenwerte = Object.values(firma).flatMap((w) => [w, ...w.split(/[,\s/]+/)]);
  // kurze Wörter wie „KFZ“ oder „Weg 1“ kämen überall vor
  const geheim = [...new Set([...firmenwerte.map(einfach).filter((w) => w.length >= 5), ...kunden.map(einfach).filter((w) => w.length >= 7)])];
  const funde = [], dateien = oeffentlich();
  for (const d of dateien) {
    const voll = path.join(wurzel, d);
    if (bilder.includes(hash(voll))) funde.push(`${d}: ist eine Datei aus daten/firma`);
    const text = einfach(fs.readFileSync(voll, 'utf8'));
    for (const g of geheim) if (text.includes(g)) funde.push(`${d}: enthält „${g}“`);
  }
  console.log(`Öffentlich werden ${dateien.length} Dateien:\n${dateien.map((d) => `  ${d}`).join('\n')}`);
  if (funde.length) stopp(`\nNicht veröffentlichen, Firmen- oder Kundendaten gefunden:\n${funde.join('\n')}`);
  console.log(`\nKeine der ${geheim.length} Angaben aus Firmendaten und Kundenstamm kommt darin vor.`);
}

function richteEin(projekt) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(projekt || '')) stopp('Bitte als NAME/PROJEKT angeben.');
  if (!fs.existsSync(SCHLUESSEL)) {
    fs.mkdirSync(path.dirname(SCHLUESSEL), { recursive: true });
    fs.writeFileSync(SCHLUESSEL, crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  }
  const quelle = `https://github.com/${projekt}/releases/latest/download/`;
  schreibe({ ...programm(), quelle, schluessel: crypto.createPublicKey(fs.readFileSync(SCHLUESSEL)).export({ type: 'spki', format: 'pem' }) });
  const seite = path.join(wurzel, 'docs', 'index.html');
  fs.writeFileSync(seite, fs.readFileSync(seite, 'utf8').replace(/href="[^"]*" id="download"/, `href="${quelle}${SETUP}" id="download"`));
  console.log(`Eingetragen: ${quelle}\nDen Schlüssel ${SCHLUESSEL} bitte sichern: Ohne ihn nehmen installierte Tools keine Updates mehr an.`);
}

function veroeffentliche(version, neu) {
  const p = programm(), marke = `v${version}`;
  if (!p.quelle) stopp('Zuerst einmalig „einrichten“ ausführen.');
  if (!neu) stopp('Bitte in einem Satz angeben, was neu ist. Der Satz erscheint im Tool.');
  if (lies('git', ['tag', '-l', marke])) stopp(`${marke} gibt es schon.`);
  pruefe();
  los(process.execPath, ['--test']);
  schreibe({ ...p, version, neu });
  los('git', ['add', '-A']); los('git', ['commit', '-m', `Version ${version}`]); los('git', ['tag', marke]);
  los('git', ['push', 'origin', 'HEAD', marke]);
  const commit = lies('git', ['rev-parse', 'HEAD']);
  let lauf = '';
  for (let i = 0; i < 30 && !lauf; i++) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
    lauf = lies('gh', ['run', 'list', '--workflow', 'setup.yml', '--commit', commit, '--json', 'databaseId', '--jq', '.[0].databaseId // ""']);
  }
  if (!lauf) stopp('GitHub hat den Bau nicht gestartet.');
  los('gh', ['run', 'watch', lauf, '--exit-status']); // bricht ab, wenn der Test auf Windows fehlschlägt
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-setup-'));
  los('gh', ['run', 'download', lauf, '--name', 'setup', '--dir', ordner]);
  const setup = path.join(ordner, SETUP), versionsdatei = path.join(ordner, 'version.json');
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(setup)).digest('hex');
  fs.writeFileSync(versionsdatei, JSON.stringify(signiere({ version, neu, sha256 }, fs.readFileSync(SCHLUESSEL))));
  los('gh', ['release', 'create', marke, setup, versionsdatei, '--title', `Version ${version}`, '--notes', neu]);
  fs.rmSync(ordner, { recursive: true });
}

const [befehl, wert] = process.argv.slice(2);
if (befehl === 'pruefen') pruefe();
else if (befehl === 'einrichten') richteEin(wert);
else if (/^\d+\.\d+\.\d+$/.test(befehl || '')) veroeffentliche(befehl, wert);
else stopp(fs.readFileSync(__filename, 'utf8').split('\n').slice(0, 4).join('\n'));
