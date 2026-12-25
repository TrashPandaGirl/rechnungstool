// Macht die Bilder für die Anleitung (docs/bilder) mit einer erfundenen Werkstatt und erfundenen Kunden.
// Nach Änderungen an der Oberfläche einfach neu laufen lassen: node werkzeug/bilder.js   (braucht Chrome und cwebp)
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { erstelleApp } = require('../server.js');
const D = require('../datendatei.js');

const ziel = path.join(__dirname, '..', 'docs', 'bilder');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-bilder-')), desktop = path.join(tmp, 'Desktop'); fs.mkdirSync(desktop);
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

const firma = { name: 'KFZ Muster', anschrift: '5280 Braunau, Musterweg 1', telefon: '07722 / 000 00', mobil: '0660 / 000 00 00', email: 'office@kfz-muster.example',
  uid: 'ATU00000000', iban: 'AT00 0000 0000 0000 0000', bic: 'MUSTERXX', steuernummer: '00 000/0000', gerichtsstand: 'Braunau' };
const kunden = [
  { nr: '10001', name: 'Mustermann Max', email: 'max@beispiel.at', anrede: 'Herr', adresse: 'Blumenweg 4', ort: '5280 Braunau', type: 'VW Golf', kennzeichen: 'BR-000 MM', erstzulassung: '2018' },
  { nr: '10001', name: 'Mustermann Max', adresse: 'Blumenweg 4', ort: '5280 Braunau', type: 'Audi A4', kennzeichen: 'BR-000 AA', erstzulassung: '2021' },
  { nr: '10002', name: 'Musterfrau Maria', email: 'maria@beispiel.at', anrede: 'Frau', adresse: 'Sonnengasse 12', ort: '5280 Braunau', type: 'Skoda Fabia', kennzeichen: 'BR-000 SF' },
  { nr: '10003', name: 'Beispiel Bau GmbH', adresse: 'Industriestraße 9', ort: '5280 Braunau', type: 'Ford Transit', kennzeichen: 'BR-000 BB', uid: 'ATU00000001' },
];

(async () => {
  const chrome = spawn(CHROME, ['--headless', '--remote-debugging-port=0', `--user-data-dir=${path.join(tmp, 'chrome')}`, '--hide-scrollbars', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const adresse = await new Promise((ok) => { let t = ''; chrome.stderr.on('data', (d) => { t += d; const m = t.match(/ws:\/\/127\.0\.0\.1:(\d+)/); if (m) ok(m[1]); }); });
  const seite = (await (await fetch(`http://127.0.0.1:${adresse}/json`)).json()).find((s) => s.type === 'page');
  const ws = new WebSocket(seite.webSocketDebuggerUrl); await new Promise((ok) => { ws.onopen = ok; });
  let n = 0; const offen = new Map();
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.method === 'Page.javascriptDialogOpening') cdp('Page.handleJavaScriptDialog', { accept: true }); if (offen.has(m.id)) { offen.get(m.id)(m); offen.delete(m.id); } };
  const cdp = (method, params = {}) => new Promise((ok, f) => { const uhr = setTimeout(() => f(new Error(`Keine Antwort: ${method} ${params.expression ?? params.url ?? ''}`)), 10000); offen.set(++n, (m) => (clearTimeout(uhr), m.error ? f(new Error(`${method}: ${m.error.message}`)) : ok(m.result))); ws.send(JSON.stringify({ id: n, method, params })); });
  const js = async (code) => { const a = await cdp('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true }); if (a.exceptionDetails) throw new Error(a.exceptionDetails.exception?.description); return a.result.value; };
  const groesse = (width, height, deviceScaleFactor = 1.5) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  const foto = async (clip) => Buffer.from((await cdp('Page.captureScreenshot', { format: 'png', ...(clip && { clip: { ...clip, scale: 1 } }) })).data, 'base64');
  const app = erstelleApp(path.join(tmp, 'daten'), { standardAblage: path.join(desktop, 'Firma') });
  try {
    // --- erfundene Logos
    const male = async (breite, hoehe, html) => { await groesse(breite, hoehe, 1); await js(`document.documentElement.innerHTML = ${JSON.stringify(`<body style="margin:0;width:${breite}px;height:${hoehe}px;display:grid;place-items:center;font-family:Arial;overflow:hidden;background:#fff">${html}`)}`); return foto(); };
    const schrift = (grau) => `<div style="position:absolute;inset:0;background:#232323"></div><div style="position:relative;font:italic 900 170px Arial;color:#fff;letter-spacing:-4px;padding-left:220px"><span style="color:${grau ? '#b4b4b4' : '#a2cd3a'}">KFZ</span> Muster</div>`;
    const siegel = (grau) => `<div style="width:160px;height:160px;border-radius:50%;border:8px solid ${grau ? '#b4b4b4' : '#a2cd3a'};display:grid;place-items:center;font:700 26px Arial;color:#444">Muster</div>`;
    const bilder = { 'logo.png': await male(1270, 374, schrift()), 'logo-grau.png': await male(1270, 374, schrift(1)), 'meisterbetrieb.png': await male(184, 184, siegel()), 'meisterbetrieb-grau.png': await male(184, 184, siegel(1)) };

    await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok));
    const basis = `http://127.0.0.1:${app.server.address().port}`;
    const api = async (m, p, d) => { const a = await fetch(`${basis}/api/${p}`, { method: m, headers: { origin: basis }, body: Buffer.isBuffer(d) ? d : d && JSON.stringify(d) }); const e = await a.json(); if (!a.ok) throw new Error(`${p}: ${e.fehler}`); return e; };
    fs.mkdirSync(ziel, { recursive: true }); // setup.webp stammt vom Windows-Test auf GitHub und bleibt

    const gehe = async (hash, warte = 900) => { await cdp('Page.navigate', { url: `${basis}/?bild=${n}${hash}` }); await pause(warte); };
    // um: diese Elemente kommen aufs Bild; rahmen: werden rot umrandet, bei mehreren mit Nummer
    const mache = async (name, um, rahmen = [], rand = 14) => {
      const clip = await js(`
        const alle = (s) => s.flatMap((x) => typeof x === 'string' ? [...document.querySelectorAll(x)].slice(0, 1) : [...document.querySelectorAll(x[0])].filter((e) => e.textContent.includes(x[1])).slice(-1));
        // der Pfad am Mac hat in der Anleitung nichts verloren
        const ersetze = (t) => t.replaceAll(${JSON.stringify(desktop)}, 'C:\\\\Users\\\\Werkstatt\\\\Desktop').replace(/C:\\\\Users.*/g, (z) => z.replaceAll('/', '\\\\'));
        document.querySelectorAll('.pfad').forEach((e) => { e.textContent = ersetze(e.textContent); });
        document.querySelectorAll('#ablage').forEach((e) => { e.value = ersetze(e.value); });
        const ziele = alle(${JSON.stringify(um)}), marken = alle(${JSON.stringify(rahmen)});
        if (ziele.length !== ${um.length} || marken.length !== ${rahmen.length}) throw new Error('Nicht gefunden: ${name}');
        const dach = document.querySelector('dialog[open]') || document.body;
        marken.forEach((e, i) => { const b = e.getBoundingClientRect(), d = document.createElement('div'); d.className = 'marke-foto';
          const f = dach === document.body ? { left: -scrollX, top: -scrollY } : dach.getBoundingClientRect();
          d.style.cssText = 'position:absolute;z-index:99;pointer-events:none;border:4px solid #d0021b;border-radius:8px;box-sizing:border-box;left:' + (b.left - f.left - 6 + (dach.scrollLeft || 0)) + 'px;top:' + (b.top - f.top - 6 + (dach === document.body ? 0 : dach.scrollTop)) + 'px;width:' + (b.width + 12) + 'px;height:' + (b.height + 12) + 'px';
          if (marken.length > 1) d.innerHTML = '<span style="position:absolute;right:-16px;top:-16px;width:30px;height:30px;border-radius:50%;background:#d0021b;color:#fff;font:700 18px/30px Arial;text-align:center">' + (i + 1) + '</span>';
          dach.append(d); });
        const r = [...ziele, ...document.querySelectorAll('.marke-foto')].map((e) => e.getBoundingClientRect());
        const x = Math.max(0, Math.min(...r.map((b) => b.left)) - ${rand}), y = Math.max(0, Math.min(...r.map((b) => b.top)) - ${rand});
        return { x: x + scrollX, y: y + scrollY, width: Math.min(innerWidth, Math.max(...r.map((b) => b.right)) + ${rand}) - x, height: Math.max(...r.map((b) => b.bottom)) + ${rand} - y };`);
      const png = path.join(tmp, `${name}.png`); fs.writeFileSync(png, await foto(clip));
      execFileSync('cwebp', ['-quiet', '-q', '88', png, '-o', path.join(ziel, `${name}.webp`)]);
      await js("document.querySelectorAll('.marke-foto').forEach((e) => e.remove());");
    };
    const tippe = (wo, text) => js(`const f = document.querySelector(${JSON.stringify(wo)}); f.focus(); f.value = ${JSON.stringify(text)}; f.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((ok) => setTimeout(ok, 800));`);

    await cdp('Page.enable'); await cdp('Emulation.setFocusEmulationEnabled', { enabled: true }); await groesse(1000, 420);
    await gehe(''); await mache('einrichten', ['main .block'], ['.dateiwahl']);
    await api('POST', 'einrichten', D.packe({ firma, bilder, kunden }));

    // --- frühere Rechnungen, damit Liste und Vorschläge gefüllt sind
    const suche = async (q) => (await api('GET', `kunden?q=${encodeURIComponent(q)}`)).personen[0].fahrzeuge;
    const schreibe = async (q, positionen, mehr = {}) => { const r = await api('POST', 'rechnungen', { kundeId: (await suche(q))[0].id }); await api('PUT', `rechnungen/${r.id}`, { ...r.daten, positionen, ...mehr }); return api('POST', `rechnungen/${r.id}/fertig`); };
    const erste = await schreibe('Musterfrau', [{ text: 'Bremsbeläge vorne', menge: '1', preis: '72' }, { text: 'Bremsflüssigkeit', menge: '1', preis: '14,50' }], { km: '84200', arbeitMenge: '1,5', arbeitPreis: '95' });
    await schreibe('Beispiel', [{ text: 'Ölfilter', menge: '1', preis: '18,90' }, { text: 'Motoröl 5W-30', menge: '5', preis: '12,40' }], { arbeitMenge: '1', arbeitPreis: '95' });
    await schreibe('Mustermann', [{ text: 'Reifen umstecken', menge: '1', preis: '40' }], { zahlung: 'bar' });

    await groesse(1200, 620);
    await gehe('#/rechnungen'); await mache('liste', ['header', '#modus', 'main table'], ['header .knopf'], 0);
    await mache('testmodus', ['header', '#modus'], [], 0);
    await gehe('#/neu'); await tippe('#suche', 'muster'); await mache('kunde-suchen', ['main h1', '.personen'], ['#suche', ['button.fahrzeug', 'VW Golf']]);
    await tippe('#suche', ''); await js("document.querySelector('#neuerKunde').click();"); await groesse(1000, 760);
    await tippe('dialog [name=name]', 'muster'); await mache('neuer-kunde', ['dialog'], ['dialog [name=name]'], 0);

    await groesse(1000, 860); await js("dialog.close(); kundenDialog(await api('GET', 'kunden/1'), 'email'); await new Promise((ok) => setTimeout(ok, 500));"); await mache('kunde-email', ['dialog'], ['dialog [name=email]', 'dialog [name=anrede]'], 0);

    // --- eine Rechnung von Anfang bis Ende
    const r = await api('POST', 'rechnungen', { kundeId: (await suche('Mustermann')).find((k) => k.type === 'VW Golf').id });
    await groesse(1500, 1500); await gehe(`#/rechnung/${r.id}`);
    await tippe('[name=km]', '61300'); await mache('rechnung-kopf', ['#titel', '.umschalter', '#kunde', '[name=km]'], ['.umschalter', '[name=km]']);
    await tippe('[data-f=text]', 'brems'); await mache('positionen', ['.positionen', '.vorschlaege'], ['.vorschlaege li']);
    await js("document.querySelector('.vorschlaege li').click(); await new Promise((ok) => setTimeout(ok, 700));"); await tippe('[data-f=preis]', '72');
    await tippe('[name=arbeitMenge]', '1,5'); await tippe('[name=arbeitPreis]', '95'); await tippe('[name=arbeitMenge]', '1,5');
    await js('document.activeElement.blur();'); await mache('summen', [['label', 'Arbeitszeit'], '.summen', '.leiste'], ['[name=arbeitMenge]', '[name=arbeitPreis]', '.leiste .haupt']);
    await groesse(1500, 900); await pause(700); await mache('vorschau', ['#titel', '.leiste', '.vorschau'], ['.vorschau .blatt']);
    await js("document.querySelector('#formular').requestSubmit(); await new Promise((ok) => setTimeout(ok, 800));"); await mache('fertigstellen', ['dialog'], ['dialog [value=zweiter]'], 0);
    await js("document.querySelector('dialog [value=nein]').click();");
    await api('POST', `rechnungen/${r.id}/fertig`);
    await groesse(1500, 1500); await gehe(`#/rechnung/${r.id}`, 1500); await mache('fertig', ['main h1', ['.block', 'Ausgeben']], ['#druck']);
    await mache('mail', [['.block', 'Ausgeben']], ['#mail', '#mailadresse']);
    await mache('korrigieren', [['.block', 'Stimmt etwas nicht?']], ['#korrektur', '#umstellen', '#storno']);
    await cdp('Page.navigate', { url: `${basis}/rechnung/${erste.id}/html?briefkopf=1&fenster=0` }); await groesse(794, 1123, 1); await pause(700);
    fs.writeFileSync(path.join(tmp, 'blatt.png'), await foto()); execFileSync('cwebp', ['-quiet', '-q', '88', path.join(tmp, 'blatt.png'), '-o', path.join(ziel, 'blatt.webp')]);

    // --- Einstellungen
    await groesse(900, 3700); await gehe('#/einstellungen');
    await mache('ordner', ['#ordnerbaum'], ['#durchsuchen']);
    await tippe('[name=stundensatz]', '95'); await mache('stundensatz', [['.block', 'Üblicher Stundensatz']], ['[name=stundensatz]']);
    await mache('papier', [['.block', 'Papier für die Kundenrechnung']], ['[name=papier]']);
    await mache('mailvorlage', ['#mailvorlage'], []);
    await mache('programm', [['.block', 'Nach neuer Version suchen']], ['#nachsehen']);
    await groesse(1000, 700); await js("document.querySelector('#echt').click();"); await mache('echtbetrieb', ['dialog'], ['dialog [name=nr]'], 0);
    await groesse(1200, 620); await gehe('#/rechnungen'); await js("zeigeUpdate({ version: '1.0.0', neu: '', verfuegbar: '1.0.1' });");
    await mache('aktualisieren', ['header', '#update'], ['#update .haupt'], 0);
    console.log(fs.readdirSync(ziel).map((f) => `${f} ${Math.round(fs.statSync(path.join(ziel, f)).size / 1024)} kB`).join('\n'));
  } finally {
    ws.close(); app.server.closeAllConnections(); app.server.close(); app.db.close();
    await new Promise((ok) => { chrome.on('exit', ok); chrome.kill(); }); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
