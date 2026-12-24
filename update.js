// Neue Versionen: nachsehen, laden, prüfen, Setup starten. Es wird nichts über diesen PC oder seine Daten übertragen.
const crypto = require('node:crypto');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn } = require('node:child_process');

const SETUP = 'Rechnungstool-Setup.exe';
const programm = JSON.parse(fs.readFileSync(path.join(__dirname, 'programm.json'), 'utf8'));

// signiert wird alles, worauf sich das Tool verlässt
const inhalt = ({ version, sha256, neu }) => Buffer.from(JSON.stringify([version, sha256, neu]));
const signiere = (v, privat) => ({ ...v, signatur: crypto.sign(null, inhalt(v), privat).toString('base64') });
const echt = (v, schluessel) => crypto.verify(null, inhalt(v), schluessel, Buffer.from(String(v.signatur), 'base64'));

const neuer = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  const i = x.findIndex((n, j) => n !== y[j]);
  return i >= 0 && x[i] > y[i];
};

function starteSetup(datei) {
  const setup = spawn(datei, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], { detached: true, stdio: 'ignore' });
  setup.on('error', (e) => console.error('Setup:', e.message)); // z. B. vom Virenschutz blockiert: das Tool läuft weiter
  setup.unref();
}

/** quelle: Adresse des Ordners mit version.json und Setup; leer = es wird nie nachgesehen */
function erstelleUpdate({ version, neu, quelle, schluessel, starte = starteSetup } = programm) {
  let gemerkt = null, zeitpunkt = 0, datei = null, laeuft = null;

  async function frage() {
    const a = await fetch(`${quelle}version.json`, { signal: AbortSignal.timeout(8000) });
    if (!a.ok) throw new Error(`version.json: ${a.status}`);
    const v = await a.json();
    if (!/^\d+\.\d+\.\d+$/.test(v.version) || !echt(v, schluessel)) throw new Error('version.json ist nicht gültig signiert');
    return neuer(v.version, version) ? v : null;
  }

  // höchstens alle sechs Stunden; ohne Internet bleibt es still, außer der Knopf „Jetzt nachsehen“ wurde gedrückt
  async function suche(jetzt) {
    let fehler = '';
    if (quelle && (jetzt || Date.now() - zeitpunkt > 6 * 3600e3)) {
      try { gemerkt = await frage(); zeitpunkt = Date.now(); }
      catch (e) { console.error('Update-Suche:', e.message); fehler = 'Es konnte nicht nachgesehen werden. Bitte die Internetverbindung prüfen.'; }
    }
    return { version, neu, verfuegbar: gemerkt?.version ?? '', fehler: jetzt ? fehler : '' };
  }

  async function ladeEinmal() {
    let v, setup;
    try {
      v = await frage();
      if (!v) throw Object.assign(new Error('Es gibt keine neuere Version.'), { status: 409 });
      const a = await fetch(`${quelle}${SETUP}`, { signal: AbortSignal.timeout(600e3) });
      if (!a.ok) throw new Error(`Setup: ${a.status}`);
      setup = Buffer.from(await a.arrayBuffer());
      if (crypto.createHash('sha256').update(setup).digest('hex') !== v.sha256) throw new Error('Prüfsumme des Setups stimmt nicht');
    } catch (e) {
      if (e.status) throw e;
      console.error('Update:', e.message);
      throw Object.assign(new Error('Die neue Version konnte nicht geladen werden. Du kannst ganz normal weiterarbeiten und es später noch einmal versuchen.'), { status: 502 });
    }
    const ordner = path.join(os.tmpdir(), 'rechnungstool-update');
    fs.rmSync(ordner, { recursive: true, force: true }); fs.mkdirSync(ordner, { recursive: true });
    datei = path.join(ordner, SETUP); fs.writeFileSync(datei, setup);
  }
  // doppelter Klick lädt nicht zweimal
  const lade = () => (laeuft ??= ladeEinmal().finally(() => { laeuft = null; }));
  const installiere = () => starte(datei);

  return { version, suche, lade, installiere };
}

module.exports = { erstelleUpdate, signiere, SETUP };
