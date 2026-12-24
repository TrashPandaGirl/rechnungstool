// Rechenweg und Rechnungsbild. Alle Beträge in Cent, alle Maße in Millimetern.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// "1.234,50" und "1234.5" -> Zahl; leer -> 0; Unsinn -> NaN
function zahl(eingabe) {
  let s = String(eingabe ?? '').replace(/[\s€]/g, '');
  if (s === '') return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  return /^-?(\d+(\.\d*)?|\.\d+)$/.test(s) ? Number(s) : NaN;
}

// kaufmännisch runden, für negative Beträge spiegelgleich (damit ein Storno exakt aufhebt)
const runde = (x) => Math.sign(x) * Math.round(Math.abs(x) + 1e-9);
const betrag = (menge, preis) => runde((runde(zahl(menge) * 1000) * runde(zahl(preis) * 100)) / 1000);

const euro = (cent) => (cent / 100).toLocaleString('de-AT',
  { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/[\u00a0\u202f ]/g, '.');
const mengeText = (m) => zahl(m).toLocaleString('de-AT', { maximumFractionDigits: 3 });
const datumText = (iso) => String(iso || '').split('-').reverse().join('.');

const leer = (p) => !['text', 'menge', 'preis'].some((f) => String(p[f] ?? '').trim());

function rechne(daten, art = 'rechnung') {
  const f = art === 'storno' ? -1 : 1;
  const zeilen = (daten.positionen || []).map((p) => f * betrag(p.menge, p.preis));
  const material = zeilen.reduce((a, b) => a + b, 0);
  const arbeit = f * betrag(daten.arbeitMenge, daten.arbeitPreis);
  const netto = material + arbeit;
  const mwst = runde((netto * Number(daten.mwst)) / 100);
  return { zeilen, material, arbeit, netto, mwst, gesamt: netto + mwst };
}

// Was vor dem Fertigstellen noch fehlt (fehler) bzw. was man prüfen sollte (warnung)
// stellen: zu jedem Fehler das Feld (bei Positionen mit Zeile ab 0), damit die Eingabe dorthin führen kann
// ausOrdner: schon ausgegebene Rechnung, dort zählt nur, was sie unlesbar macht
function pruefe(daten, { ausOrdner = false } = {}) {
  const fehler = [], stellen = [], warnung = [];
  const melde = (text, feld, zeile) => { fehler.push(text); stellen.push({ feld, zeile }); };
  const keineZahl = (w) => Number.isNaN(zahl(w));
  const k = daten.kunde || {};
  const s = rechne(daten);
  const alle = daten.positionen || [];
  if (!String(k.name || '').trim()) melde('Bitte einen Kunden auswählen.', 'kunde');
  if (!/^\d{4}-\d\d-\d\d$/.test(daten.datum || '')) melde('Das Rechnungsdatum fehlt.', 'datum');
  if (!String(daten.leistung || '').trim()) melde('Der Leistungszeitpunkt fehlt.', 'leistung');
  alle.forEach((p, i) => {
    if (leer(p)) return;
    const wo = `Position ${i + 1}: `;
    if (!String(p.text || '').trim()) melde(`${wo}Die Bezeichnung fehlt.`, 'text', i);
    if (keineZahl(p.menge)) melde(`${wo}Die Menge „${p.menge}“ ist keine gültige Zahl.`, 'menge', i);
    else if (zahl(p.preis) !== 0 && !zahl(p.menge)) melde(`${wo}Die Menge fehlt.`, 'menge', i);
    if (keineZahl(p.preis)) melde(`${wo}Der Preis „${p.preis}“ ist keine gültige Zahl.`, 'preis', i);
  });
  if (keineZahl(daten.arbeitMenge)) melde(`Die Arbeitszeit „${daten.arbeitMenge}“ ist keine gültige Zahl.`, 'arbeitMenge');
  if (keineZahl(daten.arbeitPreis)) melde(`Der Stundensatz „${daten.arbeitPreis}“ ist keine gültige Zahl.`, 'arbeitPreis');
  if (!ausOrdner && zahl(daten.arbeitMenge) && !String(daten.arbeitPreis ?? '').trim())
    melde('Für die Arbeitszeit fehlt der Stundensatz. Ohne Berechnung bitte 0 eintragen.', 'arbeitPreis');
  if (alle.every(leer) && !zahl(daten.arbeitMenge) && s.arbeit === 0) melde('Die Rechnung hat noch keine Position.', 'text', 0);
  else if (s.gesamt < 0) melde('Der Gesamtbetrag ist negativ. Für eine Korrektur bitte stornieren.', 'preis', 0);
  if (![0, 10, 13, 20].includes(Number(daten.mwst))) melde('Ungültiger Steuersatz.', 'mwst');
  if (Number(daten.mwst) === 0 && !String(daten.hinweis || '').trim())
    melde('Ohne MwSt. muss der Grund als Hinweis auf der Rechnung stehen.', 'hinweis');
  if (s.gesamt > 40000 && !(k.adresse && k.ort))
    melde('Über 400 € braucht die Rechnung die vollständige Anschrift des Kunden.', 'kunde');
  if (s.gesamt > 1000000 && !k.uid)
    warnung.push('Über 10.000 €: Ist der Kunde ein Unternehmen, muss seine UID-Nummer auf die Rechnung.');
  if (Number.isNaN(s.gesamt) && !fehler.length) melde('Der Gesamtbetrag lässt sich nicht berechnen.');
  return { fehler, stellen, warnung };
}

// Nummern im Schema JJNNN: die erste Rechnung eines neuen Jahres springt auf JJ001.
// Es zählt das Rechnungsdatum, höchstens aber das laufende Jahr (ein vertipptes Datum löst nichts aus).
function jahresNummer(naechste, datum, heute) {
  if (!(naechste >= 10000 && naechste <= 99999)) return naechste;
  const jahr = Math.min(Number(datum.slice(0, 4)), Number(heute.slice(0, 4)));
  return Math.max(naechste, (jahr % 100) * 1000 + 1);
}

// Barrechnungen haben einen eigenen Nummernkreis: 27001/bar
const nummerText = (nr, bar) => (nr ? `${nr}${bar ? '/bar' : ''}` : '');
// Solange nichts anderes eingestellt ist, beginnt er im selben Jahr wie die normalen Nummern bei JJ001
const ersteBarNummer = (naechste) => (naechste >= 10000 && naechste <= 99999 ? Math.floor(naechste / 1000) * 1000 + 1 : naechste ? 1 : 0);

function anschrift(k) {
  const zeilen = [k.name, k.zusatz, k.adresse, String(k.ort || '').replace(/^[AD]\s?-\s?(?=\d)/, '')];
  if (k.land) zeilen.push(k.land.toUpperCase());
  return zeilen.map((z) => String(z || '').trim()).filter(Boolean);
}

// Nachbau des Briefpapiers, Positionen aus scan008548.pdf ausgemessen
const px = (n) => (n * 25.4 / 300).toFixed(2);
const punkte = (...p) => p.map(([x, y]) => `${px(x)},${px(y)}`).join(' ');
// grau = Blatt für die Ablage: nur neutrale Grautöne, damit der Drucker kein Farbblatt daraus macht
const neutral = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return `#${Math.round(.299 * r + .587 * g + .114 * b).toString(16).padStart(2, '0').repeat(3)}`; };
const briefpapier = (firma, grau) => (grau ? papierbild(firma, '-grau').replace(/#[0-9a-f]{6}\b/g, neutral) : papierbild(firma, ''));
const papierbild = (firma, art) => `
<svg class="papier" viewBox="0 0 210 297" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="verlauf${art}"><stop offset="0" stop-color="#d6d6dc"/><stop offset=".36" stop-color="#fff"/>
      <stop offset=".5" stop-color="#fff"/><stop offset=".74" stop-color="#d9d9df"/><stop offset="1" stop-color="#f1f1f4"/></linearGradient>
    <clipPath id="schnitt${art}"><polygon points="${punkte([1200, 421], [1494, 54], [2456, 54], [2456, 421])}"/></clipPath>
  </defs>
  <polygon fill="url(#verlauf${art})" points="${punkte([22, 54], [1448, 54], [1155, 421], [22, 421])}"/>
  <image href="/logo${art}.png" x="${px(1190)}" y="${px(50)}" width="${px(1270)}" height="${px(374)}" clip-path="url(#schnitt${art})"/>
  <image href="/meisterbetrieb${art}.png" x="${px(1546)}" y="${px(502)}" width="${px(184)}" height="${px(184)}"/>
  <g font-size="3.3" fill="#222">
    <text x="25.4" y="52.6"><tspan font-weight="bold" textLength="28.3" lengthAdjust="spacingAndGlyphs">${esc(firma.name)}</tspan></text>
    <text x="55.4" y="52.6" textLength="44.7" lengthAdjust="spacingAndGlyphs">${esc(firma.anschrift)}</text>
    <text x="157" y="43.4" textLength="44.7" lengthAdjust="spacingAndGlyphs">${esc(firma.anschrift)}</text>
    ${[['Tel.:', firma.telefon], ['Mobil:', firma.mobil], ['E-Mail:', firma.email]].map(([a, b], i) =>
      `<text x="157" y="${47.2 + i * 3.83}">${a}</text><text x="167.7" y="${47.2 + i * 3.83}">${esc(b)}</text>`).join('')}
  </g>
  <path d="M2 105h1.8M2 148.5h1.8" stroke="#999" stroke-width=".15"/>
  <polygon fill="#a2cd3a" points="${punkte([22, 3357], [568, 3357], [495, 3445], [22, 3445])}"/>
  <polygon fill="#dedee2" points="${punkte([617, 3357], [1957, 3357], [1886, 3445], [545, 3445])}"/>
  <g font-size="3.3" fill="#222" text-anchor="middle"><text x="106" y="287.1">Service, Unfallinstandsetzung, Reparaturen, Reifen</text>
  <text x="106" y="290.9">An- und Verkauf von Fahrzeugen aller Marken</text></g>
</svg>`;

const stil = `
@page { size: A4; margin: 0 }
* { box-sizing: border-box; margin: 0; padding: 0 }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact }
body { font: 3.7mm/1.25 Arial, Helvetica, sans-serif; color: #000; background: #fff }
.seite { position: relative; width: 210mm; height: 297mm; overflow: hidden; break-after: page }
.seite:last-child { break-after: auto }
.papier { position: absolute; inset: 0; width: 210mm; height: 297mm; font-family: Arial, Helvetica, sans-serif }
.inhalt { position: absolute; inset: 0 }
.inhalt > * { position: absolute; left: 15mm; width: 181mm }
.inhalt > .anschrift { left: 25.4mm; top: 57mm; width: 76mm; font-size: 4mm; line-height: 5mm }
.anschrift div { white-space: nowrap }
.inhalt > .rechts { top: 87mm; text-align: right; font-size: 3.4mm }
.balken { background: #c8c8c8; border: .5mm solid #000; display: flex; justify-content: space-between; align-items: center; padding: 0 2mm }
.inhalt > .titel { top: 97mm; height: 8mm; font-size: 4.9mm }
.inhalt > .fahrzeug { top: 107mm }
.fahrzeug { display: grid; grid-template-columns: 37mm 66mm 37mm 1fr; line-height: 4.9mm }
.fahrzeug span:nth-child(even) { overflow-wrap: anywhere }
.inhalt > .tabelle { top: 135mm }
.inhalt > .tabelle.folge { top: 73mm }
.inhalt > .folgekopf { top: 64mm }
table { width: 100%; border-collapse: collapse; table-layout: fixed }
th { background: #c8c8c8; border: .5mm solid #000; font-weight: normal; font-size: 4.1mm; height: 6mm; text-align: center }
th:first-child { text-align: left; padding-left: 2mm }
td { padding: .55mm 2mm; vertical-align: top; text-align: right; font-variant-numeric: tabular-nums }
td:first-child { text-align: left; overflow-wrap: anywhere; white-space: pre-wrap }
.inhalt > .schluss { bottom: 15.5mm }
.schluss .reihe { display: flex; justify-content: space-between; padding: .4mm 2mm }
.schluss .summe { border: .5mm solid #000; margin-top: 1mm; padding: 1.4mm 2mm }
.schluss .gesamt { height: 9mm; margin-top: 2mm; font-size: 4.9mm }
.schluss .gesamt small { font-size: 3.5mm; font-weight: bold }
.schluss .texte { padding: 2.5mm 2mm 0; font-size: 3.5mm }
.schluss .zahlung { text-align: center }
.schluss .bank { text-align: center; font-size: 3.3mm; padding-top: 2mm }
.fenster { position: absolute; left: 20mm; top: 45mm; width: 90mm; height: 45mm; border: .5mm dashed #d0021b; border-radius: 2mm }
.entwurf { position: absolute; top: 170mm; left: 0; width: 210mm; text-align: center; font-size: 34mm; color: rgba(0,0,0,.07); transform: rotate(-30deg) }
.entwurf.test { font-size: 60mm; top: 155mm; color: rgba(0,0,0,.14) }
`;

// Verteilt die Positionen auf Seiten; der Summenblock steht immer unten auf der letzten Seite.
function umbruch() {
  const mm = document.querySelector('.seite').getBoundingClientRect().height / 297;
  const seiten = document.getElementById('seiten');
  const vorlage = document.getElementById('folgeseite');
  const schluss = document.querySelector('.schluss');
  const zeilen = [...document.querySelectorAll('tbody tr')];
  const hoehen = zeilen.map((z) => z.getBoundingClientRect().height);
  const summenHoehe = schluss.getBoundingClientRect().height;
  const kopf = document.querySelector('thead').getBoundingClientRect().height;
  const ende = 281.5 * mm;
  let seite = document.querySelector('.seite'), nr = 1, frei = ende - 135 * mm - kopf;
  const neueSeite = () => {
    seite = vorlage.content.firstElementChild.cloneNode(true);
    seiten.append(seite); nr++; frei = ende - 73 * mm - kopf;
  };
  zeilen.forEach((z, i) => {
    const letzte = i === zeilen.length - 1;
    if (frei < hoehen[i] + (letzte ? summenHoehe + 2 * mm : 0) && seite.querySelector('tbody').children.length) neueSeite();
    seite.querySelector('tbody').append(z); frei -= hoehen[i];
  });
  seite.querySelector('.inhalt').append(schluss);
  document.querySelectorAll('.seitenzahl').forEach((e, i) => { e.textContent = nr > 1 ? 'Seite ' + (i + 1) + ' von ' + nr : ''; });
}

// Hängt an die Kundenrechnung dieselben Seiten in Schwarzweiß für die eigene Ablage an.
function ablageblatt() {
  const papier = document.getElementById('graupapier').content;
  document.querySelectorAll('#seiten .seite').forEach((s) => {
    const k = s.cloneNode(true);
    k.querySelector('.papier')?.remove(); k.querySelector('.inhalt').style.transform = '';
    k.prepend(papier.cloneNode(true)); k.classList.add('ablage');
    document.getElementById('seiten').append(k);
  });
}

/** r: {art, nr, bar, daten, bezug:{nr,bar,datum}}, opt: {firma, briefkopf, ablage, fenster, test, ueberholt, versatzX, versatzY} */
function html(r, opt = {}) {
  const firma = opt.firma || {};
  const d = r.daten, k = d.kunde || {}, s = rechne(d, r.art), storno = r.art === 'storno';
  const f = storno ? -1 : 1;
  const wert = (c) => (Number.isNaN(c) ? '?' : euro(c));
  const menge = (m) => { const z = f * zahl(m); return Number.isNaN(z) ? '?' : mengeText(z); };
  const titel = `${storno ? 'Stornorechnung' : 'Rechnung'} Nr. ${nummerText(r.nr, r.bar) || r.vorschauNr || '–'}`;
  const pos = (d.positionen || []).map((p, i) => ({ p, summe: s.zeilen[i] })).filter(({ p }) => !leer(p));
  const zeilen = pos.map(({ p, summe }) => {
    const nurText = !zahl(p.menge) && !zahl(p.preis);
    return `<tr><td>${esc(p.text)}</td><td>${nurText ? '' : menge(p.menge)}</td><td>${nurText ? '' : wert(runde(zahl(p.preis) * 100))}</td><td>${nurText ? '' : wert(summe)}</td></tr>`;
  }).join('');
  const tabelle = (klasse, inhalt) => `<div class="tabelle ${klasse}"><table><colgroup><col><col style="width:17mm"><col style="width:27mm"><col style="width:29mm"></colgroup>
    <thead><tr><th>Bezeichnung</th><th>Menge</th><th>Preis €</th><th>Gesamt €</th></tr></thead><tbody>${inhalt}</tbody></table></div>`;
  const zahlung = storno
    ? `Diese Stornorechnung hebt die Rechnung Nr. ${nummerText(r.bezug.nr, r.bezug.bar)} vom ${datumText(r.bezug.datum)} vollständig auf.`
    : d.zahlung === 'bar' ? 'Betrag dankend erhalten.' : 'Zahlung nach Erhalt der Rechnung.';
  const arbeitDetail = s.arbeit ? ` (${menge(d.arbeitMenge)} Std. à € ${wert(runde(zahl(d.arbeitPreis) * 100))})` : '';
  const felder = [['TYPE:', k.type], ['Kunden-Nr.:', k.nr], ['Amtl.-Kennzeichen:', k.kennzeichen], ['Leistungszeitpunkt:', d.leistung],
    ['Erstzulassung:', k.erstzulassung], ['KM-Stand:', d.km], ['Fahrgestellnummer:', k.fahrgestellnr], ['Ihre UID-Nr.:', k.uid], ['Motornummer:', k.motornr]];
  const papier = opt.briefkopf ? briefpapier(firma) : '';
  const versatz = opt.briefkopf ? '' : ` style="transform:translate(${Number(opt.versatzX) || 0}mm,${Number(opt.versatzY) || 0}mm)"`;
  const entwurf = !r.nr ? '<div class="entwurf">ENTWURF</div>' : opt.ueberholt ? '<div class="entwurf">ÜBERHOLT</div>' : opt.test ? '<div class="entwurf test">TEST</div>' : '';
  return `<!DOCTYPE html><html lang="de-AT"><head><meta charset="utf-8"><title>${esc(titel)}</title><style>${stil}</style></head><body>
<div id="seiten"><section class="seite">${papier}${entwurf}<div class="inhalt"${versatz}>
  <div class="anschrift">${anschrift(k).map((z) => `<div>${esc(z)}</div>`).join('')}</div>
  <div class="rechts">Unsere UID-Nr.: ${esc(firma.uid)}</div>
  <div class="titel balken"><span>${esc(titel)}</span><span>${datumText(d.datum)}</span></div>
  <div class="fahrzeug">${felder.map(([a, b]) => `<span>${a}</span><span>${esc(b)}</span>`).join('')}<span></span><span class="seitenzahl"></span></div>
  ${tabelle('', zeilen)}
  <div class="schluss">
    <div class="reihe"><span>Materialkosten-Gesamt</span><span>${wert(s.material)}</span></div>
    <div class="reihe"><span>Arbeitszeit${arbeitDetail}</span><span>${wert(s.arbeit)}</span></div>
    <div class="reihe summe"><span>Summe netto</span><span>${wert(s.netto)}</span><span>${Number(d.mwst)} % MwSt.</span><span>${wert(s.mwst)}</span></div>
    <div class="gesamt balken"><small>${storno ? '' : 'Wir danken für Ihren Auftrag und wünschen gute Fahrt'}</small><span>Gesamt € &nbsp; <u>${wert(s.gesamt)}</u></span></div>
    <div class="texte">${d.hinweis ? `<div style="white-space:pre-wrap">${esc(d.hinweis)}</div>` : ''}<div class="zahlung">${zahlung}</div></div>
    <div class="bank">IBAN / BIC: ${esc(firma.iban)} / ${esc(firma.bic)} &nbsp;&nbsp; Steuer-Nr. ${esc(firma.steuernummer)}<br>Gerichtsstand ${esc(firma.gerichtsstand)}</div>
  </div></div>${opt.fenster ? '<div class="fenster"></div>' : ''}</section></div>
<template id="folgeseite"><section class="seite">${papier}${entwurf}<div class="inhalt"${versatz}>
  <div class="folgekopf reihe" style="display:flex;justify-content:space-between"><span>${esc(titel)} vom ${datumText(d.datum)}</span><span class="seitenzahl"></span></div>
  ${tabelle('folge', '')}</div></section></template>
${opt.ablage ? `<template id="graupapier">${briefpapier(firma, true)}</template>` : ''}
<script>(${umbruch})();${opt.ablage ? `(${ablageblatt})();` : ''}</script></body></html>`;
}

module.exports = { zahl, rechne, pruefe, jahresNummer, nummerText, ersteBarNummer, anschrift, html, euro, datumText };
