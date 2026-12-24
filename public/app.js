const $ = (s, w = document) => w.querySelector(s);
const inhalt = $('#inhalt'), dialog = $('#dialog');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const euro = (c) => (c == null || Number.isNaN(c) ? '–' : (c / 100).toLocaleString('de-AT', { minimumFractionDigits: 2 , maximumFractionDigits: 2 }).replace(/[\u00a0\u202f ]/g, '.'));
const datum = (iso) => String(iso || '').split('-').reverse().join('.');
const ortKurz = (k) => [k.adresse, k.ort, k.land].filter(Boolean).join(', ');

let uhr;
// rueckgaengig: Funktion für einen Knopf in der Meldung
function melde(text, fehler = false, rueckgaengig) {
  const m = $('#meldung'); m.textContent = text; m.className = fehler ? 'fehler' : '';
  if (rueckgaengig) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Rückgängig';
    b.onclick = () => { m.textContent = ''; rueckgaengig(); }; m.append(b);
  }
  clearTimeout(uhr); uhr = setTimeout(() => { m.textContent = ''; }, rueckgaengig ? 12000 : fehler ? 8000 : 3500);
}
async function api(methode, pfad, daten) {
  let a;
  try { a = await fetch(`/api/${pfad}`, { method: methode, headers: { 'Content-Type': 'application/json' }, body: daten && JSON.stringify(daten) }); }
  catch { throw new Error('Das Rechnungstool läuft nicht mehr. Bitte neu starten.'); }
  const e = await a.json();
  if (!a.ok) throw new Error(e.fehler);
  return e;
}
const sicher = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { melde(e.message, true); } };

// Klickbare Tabellenzeilen auch per Tastatur
function zeilenAktiv(wurzel, fn) {
  wurzel.querySelectorAll('tr[data-id]').forEach((z) => {
    z.tabIndex = 0; z.onclick = () => fn(Number(z.dataset.id));
    z.onkeydown = (e) => { if (e.key === 'Enter') fn(Number(z.dataset.id)); };
  });
}

// zweiter: Beschriftung eines weiteren Knopfs; die Antwort ist dann 'zweiter'
function frage(titel, text, knopf, zweiter) {
  return new Promise((ok) => {
    dialog.innerHTML = `<form method="dialog"><h2>${esc(titel)}</h2><p>${esc(text)}</p>
      <div class="zeile"><button class="haupt" value="ja">${esc(knopf)}</button>${zweiter ? `<button class="haupt" value="zweiter">${esc(zweiter)}</button>` : ''}<button value="nein" autofocus>Abbrechen</button></div></form>`;
    dialog.returnValue = ''; dialog.onclose = () => ok(dialog.returnValue === 'zweiter' ? 'zweiter' : dialog.returnValue === 'ja'); dialog.showModal();
  });
}

// ---------- Kunden
const FELDER = [['name', 'Name'], ['zusatz', 'Zusatz (z. B. z. Hd.)'], ['adresse', 'Straße und Hausnummer'], ['ort', 'PLZ und Ort'], ['land', 'Land (nur Ausland)'], ['uid', 'UID-Nummer'], ['email', 'E-Mail-Adresse'], ['anrede', 'Anrede in E-Mails'],
  ['type', 'Fahrzeug'], ['kennzeichen', 'Kennzeichen'], ['erstzulassung', 'Erstzulassung'], ['fahrgestellnr', 'Fahrgestellnummer'], ['motornr', 'Motornummer'], ['notiz', 'Interne Notiz (nicht auf der Rechnung)']];
const ANREDEN = [['', 'Allgemein'], ['Herr', 'Herr'], ['Frau', 'Frau'], ['Familie', 'Familie']];
const FAHRZEUG = ['type', 'kennzeichen', 'erstzulassung', 'fahrgestellnr', 'motornr'];

// Vorschläge unter einem Eingabefeld, per Maus oder Pfeiltasten und Enter
function vorschlagsliste(feld, liste, { hole, zeile, waehle }) {
  let lauf = 0, treffer = [], aktiv = -1;
  for (const [n, w] of [['role', 'combobox'], ['aria-autocomplete', 'list'], ['aria-expanded', 'false'], ['aria-controls', liste.id]]) feld.setAttribute(n, w);
  const schliesse = () => { lauf++; aktiv = -1; liste.hidden = true; feld.setAttribute('aria-expanded', 'false'); feld.removeAttribute('aria-activedescendant'); };
  const markiere = (i) => {
    aktiv = i;
    [...liste.children].forEach((z, n) => z.setAttribute('aria-selected', n === i));
    feld.setAttribute('aria-activedescendant', liste.children[i].id); liste.children[i].scrollIntoView({ block: 'nearest' });
  };
  const uebernimm = (i) => { const t = treffer[i]; schliesse(); waehle(t); };
  feld.addEventListener('input', sicher(async () => {
    const q = feld.value.trim();
    if (q.length < 2) return schliesse();
    const n = ++lauf, neu = await hole(q);
    if (n !== lauf) return;
    if (!neu.length) return schliesse();
    treffer = neu; aktiv = -1; feld.removeAttribute('aria-activedescendant');
    liste.innerHTML = treffer.map((t, i) => `<li role="option" id="${liste.id}-${i}" aria-selected="false">${zeile(t)}</li>`).join('');
    liste.hidden = false; feld.setAttribute('aria-expanded', 'true'); liste.scrollIntoView({ block: 'nearest' });
  }));
  feld.addEventListener('keydown', (e) => {
    if (liste.hidden) return;
    const n = treffer.length;
    if (e.key === 'ArrowDown') markiere((aktiv + 1) % n);
    else if (e.key === 'ArrowUp') markiere(aktiv < 1 ? n - 1 : aktiv - 1);
    else if (e.key === 'Enter' && aktiv >= 0) uebernimm(aktiv);
    else if (e.key === 'Escape') schliesse(); // nur die Liste, nicht den Dialog
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  feld.addEventListener('blur', schliesse);
  liste.onmousedown = (e) => e.preventDefault(); // Feld behält den Fokus, sonst ist die Liste vor dem Klick zu
  liste.onclick = (e) => { const z = e.target.closest('li'); if (z) uebernimm([...liste.children].indexOf(z)); };
}

// Namensfeld für neue Kunden: schlägt bestehende vor, Bestätigen übernimmt alles außer den Fahrzeugdaten
function namensVorschlaege(formular, setzeNr) {
  const feld = formular.elements.name;
  feld.addEventListener('input', () => setzeNr()); // anderer Name, anderer Kunde
  vorschlagsliste(feld, $('#vorschlaege', formular), {
    hole: (q) => api('GET', `personen?q=${encodeURIComponent(q)}`),
    zeile: (p) => `<strong>${esc(p.name)}</strong><div class="nebentext">${esc(ortKurz(p)) || 'Keine Anschrift hinterlegt'} · ${p.fahrzeuge === 1 ? '1 Fahrzeug' : `${p.fahrzeuge} Fahrzeuge`}</div>`,
    waehle: (p) => {
      FELDER.filter(([f]) => !FAHRZEUG.includes(f)).forEach(([f]) => { formular.elements[f].value = p[f]; });
      setzeNr(p.nr); formular.elements.anrede.dispatchEvent(new Event('change')); formular.elements.type.focus();
    },
  });
}

// feld: dort steht der Cursor beim Öffnen
function kundenDialog(k = {}, feld) {
  return new Promise((ok) => {
    let ergebnis = null, nr;
    dialog.innerHTML = `<form><h2>${k.id ? `Kunde ${esc(k.nr)} bearbeiten` : k.name ? `Neues Fahrzeug für ${esc(k.name)}` : 'Neuer Kunde'}</h2><div class="raster">
      <div class="breit vorschlagsfeld"><label>Name<input name="name" value="${esc(k.name)}" required autocomplete="off" ${k.id ? '' : 'placeholder="Tippen, um bestehende Kunden zu finden"'}></label>
        <ul id="vorschlaege" class="vorschlaege" role="listbox" aria-label="Bestehende Kunden" hidden></ul></div>
      ${FELDER.slice(1).map(([f, t]) => `<label class="${f === 'notiz' ? 'breit' : ''}">${t}${f === 'anrede' ? `<select name="anrede">${ANREDEN.map(([w, b]) => `<option value="${w}" ${w === (k.anrede || '') ? 'selected' : ''}>${b}</option>`).join('')}</select><span class="nebentext" id="anredetext"></span>`
        : `<input name="${f}" value="${esc(k[f])}" autocomplete="off" ${f === 'email' ? 'inputmode="email" placeholder="name@beispiel.at"' : ''}>`}</label>`).join('')}</div>
      ${k.andere ? `<label class="haken" style="margin-bottom:14px"><input type="checkbox" name="auchAndere" checked>Name, Anschrift, UID und E-Mail auch bei ${k.andere === 1 ? 'dem anderen Fahrzeug' : `den ${k.andere} anderen Fahrzeugen`} dieses Kunden ändern</label>` : ''}
      ${k.id ? '' : '<p class="nebentext" id="kundenNr" role="status"></p>'}
      <p class="feldfehler" id="dialogfehler" role="alert"></p>
      <div class="zeile"><button class="haupt">Speichern</button><button type="button" id="zu">Abbrechen</button></div></form>`;
    if (!k.id) {
      const setzeNr = (neu = k.nr) => { nr = neu; $('#kundenNr').textContent = nr ? `Bestehender Kunde, behält die Kunden-Nr. ${nr}.` : 'Neuer Kunde, bekommt eine neue Kunden-Nr.'; };
      setzeNr(); namensVorschlaege($('form', dialog), setzeNr);
    }
    // zeigt gleich, wie die Anrede in der E-Mail lautet
    const felder = $('form', dialog).elements;
    let lauf = 0;
    const zeigeAnrede = sicher(async () => {
      const n = ++lauf, { text } = await api('GET', `anrede?art=${encodeURIComponent(felder.anrede.value)}&name=${encodeURIComponent(felder.name.value)}`);
      if (n === lauf && $('#anredetext')) $('#anredetext').textContent = `„${text}“`;
    });
    felder.anrede.onchange = zeigeAnrede; felder.name.addEventListener('change', zeigeAnrede); zeigeAnrede();
    $('#zu').onclick = () => dialog.close();
    $('form', dialog).onsubmit = sicher(async (e) => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(e.target));
      try { ergebnis = await api(k.id ? 'PUT' : 'POST', k.id ? `kunden/${k.id}` : 'kunden', { ...d, nr, auchAndere: !!d.auchAndere }); }
      catch (f) { $('#dialogfehler').textContent = f.message; if (f.message.includes('E-Mail')) felder.email.focus(); return; } // die Meldung unten läge hinter dem Fenster
      dialog.close(); melde('Kunde gespeichert.');
    });
    dialog.onclose = () => ok(ergebnis); dialog.showModal();
    if (feld) felder[feld].focus();
  });
}

// Neuer Eintrag für einen bestehenden Kunden: alles außer dem Fahrzeug ist schon ausgefüllt
async function weiteresFahrzeug(id, nr) {
  const k = await api('GET', `kunden/${id}`);
  return kundenDialog({ ...k, id: null, andere: 0, nr: nr ?? k.nr, ...Object.fromEntries(FAHRZEUG.map((f) => [f, ''])) });
}

// Suchfeld, darunter eine Zeile je Person mit ihren Fahrzeugen; waehle(id) bei Klick auf ein Fahrzeug
const SICHTBAR = 6;
// schreibe(id): gibt es sie, hat jedes Fahrzeug zwei eigene Knöpfe statt einem
function kundenSuche(ziel, waehle, titel, { zuletzt, schreibe } = {}) {
  ziel.innerHTML = `<h1>${titel}</h1><div class="zeile" style="margin-bottom:14px"><input id="suche" type="search" style="flex:1;min-width:280px" placeholder="Name, Kennzeichen, Ort oder Kundennummer" aria-label="Kunden suchen" autocomplete="off">
    <button type="button" id="neuerKunde">Neuer Kunde</button></div><div id="treffer"></div>`;
  const feld = $('#suche', ziel), treffer = $('#treffer', ziel);
  let lauf = 0, gezeigt = '';
  const wagen = (k) => (k.type || k.kennzeichen ? `${esc(k.type) || 'Fahrzeug'}${k.kennzeichen ? ` <span>${esc(k.kennzeichen)}</span>` : ''}` : 'Ohne Fahrzeug');
  const fahrzeug = (k, i) => {
    const attribute = `class="fahrzeug${k.gesucht ? ' gesucht' : ''}" ${i >= SICHTBAR ? 'hidden' : ''}`;
    return schreibe ? `<div ${attribute}><div>${wagen(k)}</div><button type="button" data-schreibe="${k.id}">Rechnung schreiben</button><button type="button" data-id="${k.id}">Bearbeiten</button></div>`
      : `<button type="button" ${attribute} data-id="${k.id}">${wagen(k)}</button>`;
  };
  const suche = sicher(async () => {
    const n = ++lauf, q = feld.value;
    const { anzahl, personen } = await api('GET', `kunden?q=${encodeURIComponent(q)}${zuletzt ? '&zuletzt=1' : ''}`);
    if (n !== lauf) return;
    gezeigt = q;
    treffer.innerHTML = !anzahl ? `<div class="leer">${q.trim() ? 'Kein Kunde gefunden. Schreibweise prüfen oder „Neuer Kunde“ wählen.' : 'Oben den Namen oder das Kennzeichen eintippen.'}</div>`
      : `${zuletzt && !q.trim() ? '<h2>Zuletzt verwendet</h2>' : ''}<ul class="personen">${personen.map((p) => `<li><div><strong>${esc(p.name)}</strong><br>${esc(ortKurz(p)) || 'Keine Anschrift hinterlegt'}
          <div class="nebentext">Kunden-Nr. ${esc([...new Set([p.nr, ...p.fahrzeuge.map((k) => k.nr)])].join(', '))}${p.email ? ` · ${esc(p.email)}` : ''}${p.notiz ? ` · ${esc(p.notiz)}` : ''}</div></div>
        <div class="fahrzeuge">${p.fahrzeuge.map(fahrzeug).join('')}${p.fahrzeuge.length > SICHTBAR ? `<button type="button" class="leise" data-mehr>${p.fahrzeuge.length - SICHTBAR} weitere zeigen</button>` : ''}
          <button type="button" class="leise" data-neu="${p.fahrzeuge[0].id}" data-nr="${esc(p.nr)}">Neues Fahrzeug anlegen</button></div></li>`).join('')}</ul>
        ${anzahl > personen.length ? `<p class="nebentext">${personen.length} von ${anzahl} Kunden. Suche eingrenzen, um weitere zu sehen.</p>` : ''}`;
  });
  treffer.onclick = sicher(async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.id) return waehle(Number(b.dataset.id));
    if (b.dataset.schreibe) return schreibe(Number(b.dataset.schreibe));
    if ('mehr' in b.dataset) { const erstes = $('.fahrzeug[hidden]', b.parentElement); b.parentElement.querySelectorAll('[hidden]').forEach((f) => { f.hidden = false; }); b.remove(); return (erstes.matches('button') ? erstes : $('button', erstes)).focus(); }
    const k = await weiteresFahrzeug(b.dataset.neu, b.dataset.nr);
    if (k) waehle(k.id, k);
  });
  feld.oninput = suche;
  feld.onkeydown = (e) => { // nur ein mögliches Ergebnis: Enter genügt
    const alle = treffer.querySelectorAll('[data-id]');
    if (e.key === 'Enter' && alle.length === 1 && feld.value.trim() && gezeigt === feld.value) alle[0].click();
  };
  $('#neuerKunde', ziel).onclick = async () => { const k = await kundenDialog(); if (k) waehle(k.id, k); };
  suche(); feld.focus();
  return suche;
}

function seiteKunden() {
  const neu = kundenSuche(inhalt, sicher(async (id, frisch) => {
    if (!frisch) await kundenDialog(await api('GET', `kunden/${id}`));
    neu();
  }), 'Kunden und Fahrzeuge', { schreibe: sicher(async (id) => { location.hash = `#/rechnung/${(await api('POST', 'rechnungen', { kundeId: id })).id}`; }) });
}

// ---------- Rechnungsliste
async function seiteListe() {
  const { neu, konflikte } = await api('POST', 'abgleich');
  if (neu) melde(neu === 1 ? '1 Rechnung aus dem Rechnungsordner übernommen.' : `${neu} Rechnungen aus dem Rechnungsordner übernommen.`);
  const liste = await api('GET', 'rechnungen');
  if (!liste.length) { inhalt.innerHTML = '<h1>Rechnungen</h1><div class="leer"><p>Noch keine Rechnung geschrieben.</p><a class="knopf haupt" href="#/neu">Erste Rechnung schreiben</a></div>'; return; }
  inhalt.innerHTML = `<div class="zeile" style="justify-content:space-between"><h1>Rechnungen</h1><a class="knopf" href="/rechnungen.csv">Liste für Excel</a></div>
    ${konflikte.length ? `<p class="hinweise" style="padding-left:16px">Nicht übernommen, weil die Nummer schon vergeben ist oder die stornierte Rechnung fehlt: ${esc(konflikte.join(', '))}</p>` : ''}
    <input id="filter" type="search" placeholder="Nummer, Name oder Kennzeichen" aria-label="Rechnungen suchen" style="margin-bottom:14px">
    <table><thead><tr><th>Nummer</th><th>Datum</th><th>Kunde</th><th>Fahrzeug</th><th class="zahl">Gesamt €</th><th></th></tr></thead><tbody></tbody></table>`;
  const zeige = () => {
    const q = $('#filter').value.toLowerCase();
    $('tbody').innerHTML = liste.filter((r) => `${r.nrText || 'entwurf'} ${r.korrigiert?.nrText ?? ''} ${r.kunde?.name} ${r.kunde?.kennzeichen}`.toLowerCase().includes(q)).map((r) => `<tr data-id="${r.id}">
      <td><strong>${r.nrText || 'Entwurf'}</strong></td><td>${datum(r.datum)}</td><td>${esc(r.kunde?.name)}</td><td>${esc([r.kunde?.type, r.kunde?.kennzeichen].filter(Boolean).join(', '))}</td>
      <td class="zahl">${euro(r.summen.gesamt)}</td><td>${r.korrigiert ? `<span class="marke">Korrektur zu ${r.korrigiert.nrText}</span>` : r.bezug ? `<span class="marke">Storno zu ${r.bezug.nrText}</span>` : r.storno ? '<span class="marke rot">storniert</span>' : ''}</td></tr>`).join('');
    if (!$('tbody').children.length) {
      $('tbody').innerHTML = `<tr><td colspan="6" class="leer">Keine Rechnung zu „${esc($('#filter').value)}“ gefunden. <button type="button" class="leise" id="allezeigen">Suche löschen</button></td></tr>`;
      $('#allezeigen').onclick = () => { $('#filter').value = ''; zeige(); $('#filter').focus(); };
    }
    zeilenAktiv(inhalt, (id) => { location.hash = `#/rechnung/${id}`; });
  };
  $('#filter').oninput = zeige; zeige();
}

// ---------- Rechnung
let fenster = false;
let vorDemVerlassen = null; // speichert offene Eingaben, bevor die Seite wechselt

// Vorschau so groß wie möglich, sodass eine ganze Seite ins Fenster passt, höchstens in Originalgröße
const SEITE = { breite: 794, hoehe: 1123 };
function passeVorschau() {
  const f = $('#vorschau');
  if (!f) return;
  const blatt = f.parentElement, arbeit = blatt.closest('.arbeit'), neben = innerWidth > 1080;
  const platz = Math.max(300, innerHeight - (arbeit.getBoundingClientRect().top + scrollY) - blatt.previousElementSibling.offsetHeight - 24);
  const z = Math.min(1, (arbeit.clientWidth - (neben ? 508 : 0) - 2) / SEITE.breite, neben ? Math.max(0.65, platz / SEITE.hoehe) : 1);
  const h = Number(f.dataset.hoehe) || SEITE.hoehe, hoch = Math.ceil(h * z), rollt = neben && hoch > platz + 1;
  f.style.height = `${h}px`; f.style.transform = `scale(${z})`; f.style.marginBottom = `${hoch - h}px`;
  blatt.style.height = `${(rollt ? platz : hoch) + 2}px`;
  blatt.style.width = `${Math.ceil(SEITE.breite * z) + 2 + (rollt ? blatt.offsetWidth - blatt.clientWidth - 2 : 0)}px`;
}
addEventListener('resize', passeVorschau);
function zeigeVorschau(html) {
  const f = $('#vorschau');
  if (!f) return;
  const blatt = f.parentElement, oben = blatt.scrollTop;
  passeVorschau();
  f.onload = () => {
    f.style.height = '0'; f.dataset.hoehe = f.contentDocument.documentElement.scrollHeight;
    passeVorschau(); passeVorschau(); blatt.scrollTop = oben; // zweimal: der Rollbalken braucht selbst Platz
  };
  f.srcdoc = html;
}
const vorschauHtml = () => `<div class="vorschau"><label class="haken"><input type="checkbox" id="fenster" ${fenster ? 'checked' : ''}>Kuvertfenster einblenden</label>
  <div class="blatt"><iframe id="vorschau" scrolling="no" title="Vorschau der Rechnung"></iframe></div></div>`;

function seiteNeu() {
  kundenSuche(inhalt, sicher(async (id) => {
    const r = await api('POST', 'rechnungen', { kundeId: id });
    location.replace(`#/rechnung/${r.id}`);
  }), 'Für wen ist die Rechnung?', { zuletzt: true });
}

async function seiteRechnung(id) {
  const { papier } = await api('GET', 'einstellungen');
  const r = await api('GET', `rechnungen/${id}${fenster ? '?fenster=1' : ''}`);
  return r.nr ? zeigeFertig(r, papier) : zeigeEntwurf(r, papier);
}

// Nach dem Fertigstellen: Druckfenster oder E-Mail öffnen, sobald die fertige Rechnung angezeigt wird
let gleich = null;
function nachFertig(a, weg = 'druck') {
  gleich = { id: a.id, weg };
  if (a.pdfFehler) melde(`Rechnung ${a.nrText} ist fertig, aber das PDF wurde nicht gespeichert. Bitte „PDF mit Briefkopf“ anklicken.`, true);
  else melde(`Rechnung ${a.nrText} ist fertig. Gespeichert in ${a.pdfDatei?.split(/[\\/]/).slice(-4, -1).join(' › ')}`);
}
function drucke(id) {
  $('#drucker')?.remove();
  const f = document.createElement('iframe'); f.id = 'drucker'; f.style.cssText = 'position:fixed;width:210mm;height:297mm;left:-9999px;top:0;border:0';
  f.src = `/rechnung/${id}/html?druck=1`; f.onload = async () => { await Promise.all([...f.contentDocument.querySelectorAll('image')].map((b) => b.decode().catch(() => {}))); f.contentWindow.focus(); f.contentWindow.print(); };
  document.body.append(f);
}

async function sendeMail(id) {
  const b = $('#mail'); b.disabled = true; b.textContent = 'Outlook wird geöffnet …';
  try {
    const { weg } = await api('POST', `rechnungen/${id}/mail`);
    $('#mailstand').textContent = weg === 'outlook' ? 'Die E-Mail ist in Outlook offen. Siehst du sie nicht, klick unten in der Taskleiste auf Outlook. Verschickt wird sie erst, wenn du dort auf „Senden“ klickst.'
      : 'Die E-Mail ist geöffnet. Bitte nachsehen, ob Text und PDF dabei sind, und dann auf „Senden“ klicken.';
  } finally { if (b.isConnected) { b.disabled = false; b.textContent = 'Per E-Mail senden'; } }
}

function zeigeFertig(r, papier) {
  const art = r.bar ? 'Barrechnung' : 'Rechnung', andereArt = r.bar ? 'normale Rechnung' : 'Barrechnung';
  const ausweg = (wann, was, knopf) => `<li><div><strong>${wann}</strong><div class="nebentext">${was}</div></div>${knopf}</li>`;
  const auswege = r.bezug || r.storno
    ? `<div class="block"><h2>${r.storno ? 'Diese Rechnung gilt nicht mehr' : 'Diese Stornorechnung hebt eine Rechnung auf'}</h2>
      <p>${r.storno ? `Storniert mit <a href="#/rechnung/${r.storno.id}">Nr. ${r.storno.nrText}</a>.` : `Storno zu <a href="#/rechnung/${r.bezug.id}">Rechnung ${r.bezug.nrText}</a>.`}</p><button type="button" id="kopie">Neu schreiben mit denselben Angaben</button></div>`
    : `<div class="block"><h2>Stimmt etwas nicht?</h2><ul class="auswege">
      ${ausweg('Etwas ist falsch geschrieben oder gerechnet', 'Die Nummer bleibt, das PDF wird ersetzt. Hat der Kunde die Rechnung schon, braucht er danach die neue Fassung.', '<button type="button" id="korrektur">Korrigieren</button>')}
      ${ausweg('Bar und normal verwechselt', `Diese Rechnung wird storniert und gleich als ${andereArt} neu vorbereitet.`, `<button type="button" id="umstellen">Auf ${r.bar ? 'normal' : 'bar'} umstellen</button>`)}
      ${ausweg('Die Rechnung soll gar nicht gelten', 'Es entsteht eine Stornorechnung mit eigener Nummer.', '<button type="button" id="storno" class="gefahr">Stornieren</button>')}</ul>
      ${r.fassungen.length ? `<p class="nebentext">Frühere Fassungen: ${r.fassungen.map((f) => `<a href="/rechnung/${r.id}/html?briefkopf=1&fassung=${f.id}" target="_blank">bis ${datum(f.ersetzt_am.slice(0, 10))}, ${f.ersetzt_am.slice(11, 16)}</a>`).join(' · ')}</p>` : ''}</div>`;
  inhalt.innerHTML = `<div class="arbeit"><div>
    <h1>${r.art === 'storno' ? 'Stornorechnung' : art} ${r.nrText} ${r.storno ? '<span class="marke rot">storniert</span>' : ''}</h1>
    <div class="block"><strong>${esc(r.daten.kunde.name)}</strong><br>${esc(ortKurz(r.daten.kunde))}<br>${esc([r.daten.kunde.type, r.daten.kunde.kennzeichen].filter(Boolean).join(', '))}
      <div class="summen"><span>Rechnungsdatum</span><span class="zahl">${datum(r.daten.datum)}</span><span class="gesamt">Gesamt</span><span class="zahl gesamt">€ ${euro(r.summen.gesamt)}</span></div></div>
    <div class="block"><h2>Ausgeben</h2><div class="zeile"><button class="haupt" id="druck">Drucken</button><a class="knopf" href="/rechnung/${r.id}/pdf" target="_blank">PDF mit Briefkopf</a>${r.kontakt.email && !r.storno ? '<button type="button" id="mail">Per E-Mail senden</button>' : ''}${r.bezug || r.storno ? '' : '<button type="button" id="kopie" class="leise">Als Vorlage für eine neue Rechnung</button>'}</div>
      ${r.storno ? '' : r.kontakt.email ? `<p class="nebentext">E-Mail an ${esc(r.kontakt.email)}, „${esc(r.kontakt.text)}“ <button type="button" id="mailadresse" class="leise knapp">Ändern</button></p><p id="mailstand" role="status"></p>`
        : '<p class="nebentext">Keine E-Mail-Adresse hinterlegt. <button type="button" id="mailadresse" class="leise knapp">E-Mail-Adresse eintragen</button></p>'}
      <p class="nebentext">Gedruckt wird zweimal: in Farbe für den Kunden, danach in Schwarzweiß für die Ablage. ${papier === 'vorgedruckt' ? 'Papier einlegen: zuerst Briefpapier, danach weißes Papier. ' : ''}Im Druckfenster „Farbe“, einseitigen Druck und Skalierung 100 % einstellen.</p>
      ${r.pdfDatei ? `<p class="nebentext pfad">Gespeichert als ${esc(r.pdfDatei)}</p>` : ''}</div>
    ${auswege}
  </div>${vorschauHtml()}</div>`;
  zeigeVorschau(r.html);
  $('#fenster').onchange = (e) => { fenster = e.target.checked; lade(); };
  $('#druck').onclick = () => drucke(r.id);
  if ($('#mail')) $('#mail').onclick = sicher(() => sendeMail(r.id));
  if ($('#mailadresse')) $('#mailadresse').onclick = sicher(async () => { if (await kundenDialog(await api('GET', `kunden/${r.daten.kunde.id}`), 'email')) lade(); });
  if (gleich?.id === r.id) { if (gleich.weg === 'mail' && $('#mail')) $('#mail').click(); else drucke(r.id); }
  gleich = null;
  $('#kopie').onclick = sicher(async () => { const n = await api('POST', `rechnungen/${r.id}/kopie`); location.hash = `#/rechnung/${n.id}`; });
  if ($('#korrektur')) $('#korrektur').onclick = sicher(async () => { const n = await api('POST', `rechnungen/${r.id}/korrektur`); location.hash = `#/rechnung/${n.id}`; });
  if ($('#umstellen')) $('#umstellen').onclick = sicher(async () => {
    if (!await frage(`Rechnung ${r.nrText} auf ${r.bar ? 'normal' : 'bar'} umstellen?`, `Die Rechnung wird storniert, das lässt sich nicht rückgängig machen. Danach öffnet sich die neue ${andereArt} mit denselben Angaben zum Prüfen und Fertigstellen.`, 'Umstellen')) return;
    $('#umstellen').disabled = true; melde('Storno wird erstellt …');
    const s = await api('POST', `rechnungen/${r.id}/storno`);
    const n = await api('POST', `rechnungen/${r.id}/kopie`, { zahlung: r.bar ? 'offen' : 'bar' });
    location.hash = `#/rechnung/${n.id}`; melde(`Storno ${s.nrText} ist erstellt. Jetzt die neue ${andereArt} prüfen und fertigstellen.`);
  });
  if ($('#storno')) $('#storno').onclick = sicher(async () => {
    if (!await frage(`Rechnung ${r.nrText} stornieren?`, 'Es wird eine Stornorechnung mit eigener Nummer erstellt. Das lässt sich nicht rückgängig machen.', 'Stornieren')) return;
    $('#storno').disabled = true; melde('Storno wird erstellt …');
    const s = await api('POST', `rechnungen/${r.id}/storno`); nachFertig(s); location.hash = `#/rechnung/${s.id}`;
  });
}

function zeigeEntwurf(r, papier) {
  const d = r.daten, fertigText = r.korrigiert ? 'Korrektur übernehmen' : 'Rechnung fertigstellen';
  const kunde = () => {
    const k = d.kunde || {};
    return `<div class="kundenkopf"><div><strong>${esc(k.name)}</strong><br>${esc(ortKurz(k)) || '<span class="gefahr">Keine Anschrift hinterlegt</span>'}<br>
      <span class="nebentext">${esc([k.type, k.kennzeichen, k.uid].filter(Boolean).join(', '))}</span></div>
      <div class="zeile"><button type="button" id="kundeBearbeiten">Bearbeiten</button><button type="button" id="weiteres">Neues Fahrzeug anlegen</button></div></div>`;
  };
  const position = (p = {}) => `<tr><td class="vorschlagsfeld"><textarea data-f="text" rows="1" aria-label="Bezeichnung">${esc(p.text)}</textarea></td>
    <td><input data-f="menge" class="zahl" inputmode="decimal" value="${esc(p.menge)}" aria-label="Menge"></td><td><input data-f="preis" class="zahl" inputmode="decimal" value="${esc(p.preis)}" aria-label="Preis netto"></td>
    <td class="zahl" data-summe></td><td><button type="button" class="leise" data-weg title="Position entfernen" aria-label="Position entfernen">✕</button></td></tr>`;
  const start = d.positionen.length ? d.positionen : [{}, {}, {}];
  inhalt.innerHTML = `<div class="arbeit"><form id="formular" autocomplete="off">
    <h1 id="titel"></h1>
    <fieldset class="umschalter" ${r.korrigiert ? 'disabled' : ''}><legend>Art der Rechnung</legend>
      ${[['offen', 'Rechnung', 'Der Kunde zahlt nach Erhalt'], ['bar', 'Barrechnung', 'Betrag dankend erhalten']].map(([w, t, u]) => `<label><input type="radio" name="zahlung" value="${w}" ${(d.zahlung === 'bar') === (w === 'bar') ? 'checked' : ''}><span><strong>${t}</strong><br>${u}</span></label>`).join('')}</fieldset>
    ${r.korrigiert ? '<p class="nebentext">Die Art bleibt beim Korrigieren gleich. Zum Wechseln in der fertigen Rechnung „Bar und normal verwechselt“ wählen.</p>' : ''}
    <div class="block" id="kunde">${kunde()}</div>
    <div class="block raster"><label>Rechnungsdatum<input type="date" name="datum" value="${esc(d.datum)}"></label>
      <label>Leistungszeitpunkt<input name="leistung" value="${esc(d.leistung)}"></label><label>KM-Stand<input name="km" value="${esc(d.km)}"></label></div>
    <div class="block"><table class="positionen"><thead><tr><th>Material und Teile</th><th style="width:90px">Menge</th><th style="width:120px">Preis netto</th><th class="zahl" style="width:110px">Gesamt</th><th style="width:48px"></th></tr></thead>
      <tbody>${start.map(position).join('')}</tbody></table>
      <button type="button" id="mehr" class="leise">Weitere Position</button>
      <div class="raster" style="margin-top:12px"><label>Arbeitszeit (Stunden)<input name="arbeitMenge" inputmode="decimal" value="${esc(d.arbeitMenge)}"></label>
        <label>Stundensatz netto<input name="arbeitPreis" inputmode="decimal" value="${esc(d.arbeitPreis)}"></label>
        <label>MwSt.<select name="mwst">${[20, 13, 10, 0].map((m) => `<option value="${m}" ${m === d.mwst ? 'selected' : ''}>${m} %</option>`).join('')}</select></label></div>
      <div class="summen"><span>Material</span><span class="zahl" data-s="material"></span><span>Arbeitszeit</span><span class="zahl" data-s="arbeit"></span>
        <span>Summe netto</span><span class="zahl" data-s="netto"></span><span>MwSt.</span><span class="zahl" data-s="mwst"></span><span class="gesamt">Gesamt €</span><span class="zahl gesamt" data-s="gesamt"></span></div></div>
    <div class="block raster"><label class="breit">Hinweis auf der Rechnung (optional)<textarea name="hinweis" rows="2">${esc(d.hinweis)}</textarea></label></div>
    <div class="leiste"><div id="hinweise" role="alert"></div>
    <div class="zeile"><span class="betrag">Gesamt € <strong data-s="gesamt"></strong></span><button class="haupt">${fertigText}</button><button type="button" id="loeschen" class="leise gefahr">${r.korrigiert ? 'Korrektur verwerfen' : 'Entwurf löschen'}</button><span class="nebentext" id="stand">Entwurf gespeichert</span></div></div>
  </form>${vorschauHtml()}</div>`;

  const formular = $('#formular'), koerper = $('.positionen tbody');
  const lies = () => ({ ...Object.fromEntries(new FormData(formular)), kunde: d.kunde,
    positionen: [...koerper.rows].map((z) => Object.fromEntries([...z.querySelectorAll('[data-f]')].map((e) => [e.dataset.f, e.value]))) });
  let warte, offen = false, geprueft = false, letzte = Promise.resolve(), hinweise = r.hinweise, kontakt = r.kontakt, geplanteNr = r.geplanteNr, nrText = r.nrText;
  const zeige = (a) => {
    hinweise = a.hinweise; kontakt = a.kontakt; geplanteNr = a.geplanteNr; nrText = a.nrText;
    [...koerper.rows].forEach((z, i) => { $('[data-summe]', z).textContent = a.summen.zeilen[i] ? euro(a.summen.zeilen[i]) : ''; });
    inhalt.querySelectorAll('[data-s]').forEach((e) => { e.textContent = euro(a.summen[e.dataset.s]); });
    zeigeHinweise();
    $('#titel').textContent = r.korrigiert ? `Rechnung ${r.korrigiert.nrText} korrigieren` : `${a.nrText ? '' : 'Neue '}${a.bar ? 'Barrechnung' : 'Rechnung'} ${a.nrText}`;
    zeigeVorschau(a.html);
  };
  const liste = (t) => (t.length ? `<ul class="hinweise">${t.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
  // Fehler erst nach dem ersten Versuch fertigzustellen, danach laufend, bis sie behoben sind
  const stelle = ({ feld, zeile }) => (feld === 'kunde' ? $('#kundeBearbeiten') : zeile === undefined ? formular.elements[feld] : koerper.rows[zeile]?.querySelector(`[data-f=${feld}]`));
  const zeigeHinweise = () => {
    formular.querySelectorAll('[aria-invalid]').forEach((f) => f.removeAttribute('aria-invalid'));
    if (geprueft) hinweise.stellen.forEach((s) => stelle(s)?.setAttribute('aria-invalid', 'true'));
    const neu = liste([...(geprueft ? hinweise.fehler : []), ...hinweise.warnung]), h = $('#hinweise');
    if (h.innerHTML !== neu) h.innerHTML = neu;
  };
  const speichere = () => {
    clearTimeout(warte); offen = false;
    const daten = lies();
    letzte = letzte.catch(() => {}).then(async () => {
      const a = await api('PUT', `rechnungen/${r.id}${fenster ? '?fenster=1' : ''}`, daten);
      if (!offen && formular.isConnected) { zeige(a); $('#stand').textContent = 'Entwurf gespeichert'; }
    });
    return letzte;
  };
  const geaendert = () => { offen = true; $('#stand').textContent = 'Wird gespeichert …'; clearTimeout(warte); warte = setTimeout(sicher(speichere), 400); };
  vorDemVerlassen = () => (offen ? speichere() : letzte);
  formular.oninput = (e) => (e.target.name === 'zahlung' ? sicher(speichere)() : geaendert()); // Nummer gleich anzeigen
  $('#fenster').onchange = (e) => { fenster = e.target.checked; sicher(speichere)(); };
  $('#mehr').onclick = () => { koerper.insertAdjacentHTML('beforeend', position()); koerper.lastElementChild.querySelector('textarea').focus(); };
  // Bezeichnung aus früheren Rechnungen, samt letztem Preis; danach geht es bei der Menge weiter
  let listen = 0;
  koerper.addEventListener('focusin', ({ target: feld }) => {
    if (feld.dataset.f !== 'text' || feld.hasAttribute('role')) return;
    feld.insertAdjacentHTML('afterend', `<ul class="vorschlaege" id="positionen${++listen}" role="listbox" aria-label="Aus früheren Rechnungen" hidden></ul>`);
    vorschlagsliste(feld, feld.nextElementSibling, {
      hole: (q) => api('GET', `positionen?q=${encodeURIComponent(q)}`),
      zeile: (v) => `<span class="vorschlagszeile"><strong>${esc(v.name)}</strong>${v.preis ? `<span class="nebentext">zuletzt € ${esc(v.preis)} am ${datum(v.datum)}</span>` : ''}</span>`,
      waehle: (v) => {
        const f = (n) => $(`[data-f=${n}]`, feld.closest('tr'));
        feld.value = v.name; if (v.preis) f('preis').value = v.preis; if (!f('menge').value.trim()) f('menge').value = '1';
        geaendert(); f('menge').focus(); f('menge').select();
      },
    });
  });
  koerper.onclick = (e) => { const b = e.target.closest('[data-weg]'); if (b) entferne(b.closest('tr')); };
  const entferne = (z) => {
    const danach = z.nextElementSibling, leer = [...z.querySelectorAll('[data-f]')].every((f) => !f.value.trim());
    z.remove(); geaendert(); (danach?.querySelector('textarea') ?? $('#mehr')).focus();
    if (!leer) melde('Position entfernt.', false, () => { if (!formular.isConnected) return; koerper.insertBefore(z, danach?.isConnected ? danach : null); geaendert(); z.querySelector('textarea').focus(); });
  };
  // Enter springt weiter statt abzuschicken; in der letzten Zeile entsteht eine neue
  formular.onkeydown = (e) => {
    if (e.key !== 'Enter' || e.shiftKey || !e.target.matches('input, [data-f]')) return;
    e.preventDefault();
    if (e.target.dataset.f === 'preis' && e.target.closest('tr') === koerper.lastElementChild) return $('#mehr').click();
    const felder = [...formular.querySelectorAll('input, select, textarea')]; felder[felder.indexOf(e.target) + 1]?.focus();
  };
  const verdrahteKunde = () => {
    const setze = (k) => { if (!k) return; d.kunde = k; $('#kunde').innerHTML = kunde(); verdrahteKunde(); geaendert(); };
    $('#kundeBearbeiten').onclick = sicher(async () => setze(await kundenDialog(await api('GET', `kunden/${d.kunde.id}`))));
    $('#weiteres').onclick = sicher(async () => setze(await weiteresFahrzeug(d.kunde.id)));
  };
  verdrahteKunde();
  $('#loeschen').onclick = sicher(async () => {
    if (!await (r.korrigiert ? frage('Korrektur verwerfen?', `Die Rechnung ${r.korrigiert.nrText} bleibt, wie sie war.`, 'Verwerfen') : frage('Entwurf löschen?', 'Die eingegebenen Positionen gehen verloren.', 'Löschen'))) return;
    clearTimeout(warte); offen = false; vorDemVerlassen = null; await letzte.catch(() => {});
    await api('DELETE', `rechnungen/${r.id}`); location.hash = r.korrigiert ? `#/rechnung/${r.korrigiert.id}` : '#/rechnungen';
  });
  formular.onsubmit = sicher(async (e) => {
    e.preventDefault(); await speichere();
    geprueft = true; zeigeHinweise();
    if (hinweise.fehler.length) { const f = hinweise.stellen.map(stelle).find(Boolean); f?.focus(); f?.select?.(); return; }
    if (!geplanteNr) return nummerFestlegen();
    const fertig = r.korrigiert ? 'Übernehmen' : 'Fertigstellen', mail = kontakt.email;
    const weg = await frage(r.korrigiert ? `Korrektur für Rechnung Nr. ${nrText} übernehmen?` : `Als Rechnung Nr. ${nrText} fertigstellen?`, `Gesamt € ${$('[data-s=gesamt]').textContent}. ${r.korrigiert ? 'Die bisherige Fassung bleibt im Tool einsehbar.' : 'Bei einem Fehler lässt sich die Rechnung später korrigieren.'} Das PDF wird ${r.korrigiert ? 'ersetzt' : 'gespeichert'} und ${mail ? `das Druckfenster oder eine E-Mail an ${mail} geöffnet. Beides geht auch später noch` : 'das Druckfenster geöffnet'}.${papier === 'vorgedruckt' ? ' Papier einlegen: zuerst Briefpapier, danach weißes Papier.' : ''}`, mail ? `${fertig} und drucken` : fertig, mail && `${fertig} und E-Mail`);
    if (!weg) return;
    const knopf = $('#formular .haupt'); knopf.disabled = true; knopf.textContent = 'Wird fertiggestellt …';
    let a;
    try { a = await api('POST', `rechnungen/${r.id}/fertig`); nachFertig(a, weg === 'zweiter' ? 'mail' : 'druck'); }
    catch (f) { knopf.disabled = false; knopf.textContent = fertigText; throw f; }
    vorDemVerlassen = null;
    if (a.id === r.id) lade(); else location.replace(`#/rechnung/${a.id}`);
  });
  zeige(r);
}

function nummerFestlegen() {
  dialog.innerHTML = `<form><h2>Nächste Rechnungsnummer</h2><p>Das Tool kennt die letzte Nummer aus Excel noch nicht. Welche Nummer soll die nächste Rechnung bekommen? Danach zählt es selbst weiter.</p>
    <label>Rechnungsnummer<input name="nr" inputmode="numeric" required></label><div class="zeile" style="margin-top:16px"><button class="haupt">Festlegen</button><button type="button" id="zu">Abbrechen</button></div></form>`;
  $('#zu').onclick = () => dialog.close(); dialog.onclose = null;
  $('form', dialog).onsubmit = sicher(async (e) => {
    e.preventDefault(); await api('PUT', 'einstellungen', { naechsteNr: e.target.nr.value.trim() });
    dialog.close(); $('#formular').requestSubmit();
  });
  dialog.showModal();
}

// ---------- Testmodus
const zeigeModus = (e) => { $('#modus').hidden = e.modus !== 'test'; };
async function wechsle(daten, text) {
  zeigeModus(await api('POST', 'modus', daten)); vorDemVerlassen = null; melde(text);
  if (location.hash === '#/rechnungen') lade(); else location.hash = '#/rechnungen';
}
$('#reset').onclick = sicher(async () => {
  if (await frage('Test zurücksetzen?', 'Alle Testrechnungen und Änderungen an Kunden aus dem Test werden gelöscht. Der ursprüngliche Kundenstamm ist danach wieder da.', 'Zurücksetzen'))
    await wechsle({ aktion: 'zuruecksetzen' }, 'Test zurückgesetzt.');
});
function echtbetriebDialog() {
  dialog.innerHTML = `<form><h2>Echtbetrieb starten?</h2><p>Ab dann zählt jede Rechnung: Nummern werden endgültig vergeben. Fertige Rechnungen lassen sich korrigieren oder stornieren, aber nicht löschen.</p>
    <p>Testrechnungen und Kundenänderungen aus dem Test werden gelöscht. Stundensatz, Rechnungsordner und Druckeinstellungen bleiben erhalten.</p>
    <label>Nummer der ersten echten Rechnung<input name="nr" inputmode="numeric" required autocomplete="off"></label>
    <p class="nebentext">Barrechnungen zählen eigens und beginnen im selben Jahr bei 001, z. B. 27001/bar. Ändern lässt sich das unter „Einstellungen“.</p>
    <div class="zeile" style="margin-top:16px"><button class="haupt">Echtbetrieb starten</button><button type="button" id="zu">Abbrechen</button></div></form>`;
  $('#zu').onclick = () => dialog.close(); dialog.onclose = null;
  $('form', dialog).onsubmit = sicher(async (e) => {
    e.preventDefault();
    await wechsle({ aktion: 'echt', naechsteNr: e.target.nr.value.trim() }, 'Echtbetrieb gestartet.'); dialog.close();
  });
  dialog.showModal();
}

// ---------- Einrichten und Aktualisieren
function zeigeFirma(e) {
  document.title = `Rechnungen – ${e.firma}`;
  const logo = $('#logo'); logo.src = '/logo.png'; logo.alt = e.firma; logo.hidden = false;
}
async function leseDatenEin(datei) {
  const a = await fetch('/api/einrichten', { method: 'POST', body: datei }), e = await a.json();
  if (!a.ok) throw new Error(e.fehler);
  return e;
}
function seiteEinrichten() {
  document.body.classList.add('einrichten');
  inhalt.innerHTML = `<div class="block"><h1>Einmalig einrichten</h1>
    <p>Wähle die Datei mit euren Firmendaten und Kunden aus. Sie liegt auf dem USB-Stick und endet auf „.rechnungsdaten“.</p>
    <label class="knopf haupt dateiwahl"><span>Datei auswählen</span><input type="file" id="datei" accept=".rechnungsdaten"></label>
    <p class="feldfehler" id="dateifehler" role="alert"></p></div>`;
  const feld = $('#datei'), text = $('.dateiwahl span');
  feld.onchange = async () => {
    if (!feld.files[0]) return;
    feld.disabled = true; text.textContent = 'Wird eingelesen …'; $('#dateifehler').textContent = '';
    try { await leseDatenEin(feld.files[0]); location.hash = ''; location.reload(); }
    catch (f) { feld.disabled = false; feld.value = ''; text.textContent = 'Andere Datei auswählen'; $('#dateifehler').textContent = f.message; }
  };
}

function zeigeUpdate(u) {
  const b = $('#update');
  if (u.verfuegbar) {
    b.innerHTML = '<strong>Neue Version verfügbar</strong> <span>Dauert etwa eine Minute. Kunden, Rechnungen und Einstellungen bleiben.</span> <button class="haupt">Jetzt aktualisieren</button>';
    $('button', b).onclick = () => aktualisiere(u); b.hidden = false; return;
  }
  // einmal nach dem Aktualisieren zeigen, was neu ist
  if (!u.version || localStorage.version === u.version) return;
  const erste = !localStorage.version; localStorage.version = u.version;
  if (erste || !u.neu) return;
  b.innerHTML = `<strong>Neu</strong> <span>${esc(u.neu)}</span> <button>Verstanden</button>`;
  $('button', b).onclick = () => { b.hidden = true; }; b.hidden = false;
}
async function aktualisiere(u) {
  const b = $('#update');
  try {
    const v = vorDemVerlassen; if (v) await v(); // offene Eingaben zuerst speichern
    dialog.innerHTML = '<h2>Neue Version wird installiert</h2><p id="fortschritt" role="status">Bitte das Fenster offen lassen. Es geht gleich von selbst weiter.</p>';
    dialog.oncancel = (e) => e.preventDefault(); dialog.onclose = null; dialog.showModal();
    await api('POST', 'update');
  } catch (f) { dialog.oncancel = null; dialog.close(); melde(f.message, true); return; }
  b.hidden = true; localStorage.version = u.version; // die alte: danach erscheint, was neu ist
  const ende = Date.now() + 180e3;
  for (;;) {
    await new Promise((ok) => setTimeout(ok, 1500));
    const jetzt = await fetch('/api/version').then((a) => a.json()).catch(() => null);
    if (jetzt && jetzt.version !== u.version) { vorDemVerlassen = null; location.reload(); return; }
    if (Date.now() > ende) { $('#fortschritt').textContent = 'Das hat nicht geklappt. Bitte dieses Fenster schließen und das Rechnungstool über das Symbol am Desktop öffnen. Deine Daten sind gesichert.'; return; }
  }
}

// ---------- Einstellungen
// Speicherort als Ordnerbaum: zeigt die Ordner, wie sie am PC liegen, und jede Stufe ist dort änderbar, wo sie steht
function ordnerbaum(ziel, e) {
  const symbol = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.7l2 2.5h8.3A1.5 1.5 0 0 1 21 9v8.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>';
  const stufe = (kopf, da, inhalt, kinder = '') => `<li><div class="stufe">${symbol}<div><div class="stufenkopf"><strong>${esc(kopf)}</strong><span class="marke${da ? ' da' : ''}">${da ? 'gibt es schon' : 'wird angelegt'}</span></div>${inhalt}</div></div>${kinder && `<ul>${kinder}</ul>`}</li>`;
  const zeige = (fokus) => {
    const b = e.baum, [heuer, danach] = b.beispiele;
    const rechnungen = [['ordnerNormal', 'normale Rechnungen'], ['ordnerBar', 'Barrechnungen']].map(([f, t], i) =>
      stufe(b.ordner[i].name, b.ordner[i].da, `<label>Ordner für ${t}<input id="${f}" value="${esc(e[f])}" autocomplete="off"></label>`)).join('');
    const kunde = `<li><div class="stufe">${symbol}<div><strong>Kunde</strong><div class="nebentext">Jeder Kunde bekommt darin seinen eigenen Ordner mit seinen PDFs.</div></div></div></li>`;
    const jahr = stufe(b.jahr.name, b.jahr.da, `<label>Welches Jahr?<select id="jahresordner"><option value="">Automatisch: das Jahr der Rechnung</option>${b.jahre.map((j) => `<option value="${j.jj}" ${j.jj === e.jahresordner ? 'selected' : ''}>Immer ${esc(j.name)}</option>`).join('')}</select></label>
      <div class="nebentext">${e.jahresordner ? `Alle neuen Rechnungen kommen in „${esc(b.jahr.name)}“, egal welches Datum sie haben.` : `Rechnungsdatum ${heuer.jahr} kommt in „${esc(heuer.name)}“, ${danach.jahr} in „${esc(danach.name)}“.`}</div>`, rechnungen + kunde);
    ziel.innerHTML = `<h2 id="baumtitel">Wohin kommen die Rechnungen?</h2><p class="nebentext">So liegen die Ordner auf diesem PC. Änderungen gelten für alle neuen Rechnungen.</p>
      <ul class="baum">${stufe(b.wurzel.pfad.split(/[\\/]/).filter(Boolean).at(-1) ?? b.wurzel.pfad, b.wurzel.da, `<label>Hauptordner, in dem die Buchhaltung liegt<input id="ablage" value="${esc(b.wurzel.pfad)}" autocomplete="off"></label>
        <div class="zeile"><button type="button" id="durchsuchen">Durchsuchen</button>${e.ablage ? '<button type="button" id="standard" class="leise">Zurück zu Firma am Desktop</button>' : ''}</div>`,
      b.test ? `<li><div class="stufe">${symbol}<div><strong>TEST</strong><div class="nebentext">Nur im Testmodus, damit keine Testrechnung zwischen die echten kommt.</div></div></div><ul>${jahr}</ul></li>` : jahr)}</ul>
      <p class="hinweise" id="baumfehler" role="alert" hidden></p>`;
    const speichere = async (id, wert) => {
      try { Object.assign(e, await api('PUT', 'einstellungen', { [id]: wert })); zeige(id); melde('Speicherort gespeichert.'); }
      catch (f) { zeige(id); $('#baumfehler').textContent = f.message; $('#baumfehler').hidden = false; }
    };
    for (const id of ['ablage', 'jahresordner', 'ordnerNormal', 'ordnerBar']) {
      const feld = $(`#${id}`);
      feld.onchange = () => speichere(id, feld.value);
      if (feld.matches('input')) feld.onkeydown = (ev) => { if (ev.key === 'Enter') feld.blur(); };
    }
    if ($('#standard')) $('#standard').onclick = () => speichere('ablage', '');
    $('#durchsuchen').onclick = async () => {
      const knopf = $('#durchsuchen'); knopf.disabled = true; knopf.textContent = 'Auswahlfenster ist offen …';
      try { const { ordner } = await api('POST', 'ordner'); if (ordner) await speichere('ablage', ordner); else zeige('durchsuchen'); }
      catch (f) { zeige('durchsuchen'); $('#baumfehler').textContent = f.message; $('#baumfehler').hidden = false; }
    };
    if (fokus) $(`#${fokus}`)?.focus();
  };
  zeige();
}

async function seiteEinstellungen() {
  const e = await api('GET', 'einstellungen');
  inhalt.innerHTML = `<h1>Einstellungen</h1><p class="nebentext">Jede Änderung wird sofort gespeichert.</p><section class="block" id="ordnerbaum" style="max-width:760px" aria-labelledby="baumtitel"></section>
    <form style="max-width:760px" autocomplete="off">
    <div class="block raster"><label>Nächste Rechnungsnummer<input name="naechsteNr" inputmode="numeric" value="${esc(e.naechsteNr)}"></label>
      <label>Nächste Barrechnung (ohne /bar)<input name="naechsteNrBar" inputmode="numeric" value="${esc(e.naechsteNrBar)}"></label>
      <label>Üblicher Stundensatz netto<input name="stundensatz" inputmode="decimal" value="${esc(e.stundensatz)}"></label>
      <p class="nebentext breit" style="margin:0">Bei Nummern wie 27001 (Jahr und laufende Nummer) beginnt die erste Rechnung eines neuen Jahres von selbst bei 28001, 29001 usw. Barrechnungen zählen eigens: 27001/bar, 27002/bar.</p></div>
    <div class="block"><h2>Drucken</h2><label>Papier für die Kundenrechnung<select name="papier"><option value="weiss">Weißes Papier, der Briefkopf wird in Farbe mitgedruckt</option><option value="vorgedruckt" ${e.papier === 'vorgedruckt' ? 'selected' : ''}>Vorgedrucktes Briefpapier, der Briefkopf wird nicht gedruckt</option></select></label>
      <p class="nebentext">Das zweite Blatt für die Ablage ist immer schwarzweiß mit Briefkopf, auf weißem Papier.</p>
      <div id="ausrichten"><p class="nebentext">Sitzt der Druck auf dem Briefpapier verschoben, hier in Millimetern korrigieren. Minus schiebt nach links bzw. oben.</p>
      <div class="raster"><label>Nach rechts (mm)<input name="versatzX" value="${esc(e.versatzX)}"></label><label>Nach unten (mm)<input name="versatzY" value="${esc(e.versatzY)}"></label></div></div></div>
    <div class="block" id="mailvorlage"><h2>E-Mail an Kunden</h2><p class="nebentext">Dieser Text steht in jeder neuen E-Mail. Die grünen Wörter ersetzt das Tool durch die Angaben der Rechnung. Eine Signatur aus Outlook kommt darunter dazu.</p>
      <label>Betreff<input name="mailBetreff" value="${esc(e.mailBetreff)}"></label>
      <label style="margin-top:14px">Text<textarea name="mailText" rows="10">${esc(e.mailText)}</textarea></label>
      <div class="zeile platzhalter" role="group" aria-label="Angabe einfügen"><span class="nebentext">An der Schreibmarke einfügen:</span>${Object.keys(e.mailBeispiel).map((n) => `<button type="button" data-platz="{${n}}">${n}</button>`).join('')}</div>
      <h3>So sieht es zum Beispiel aus</h3><div class="mailbeispiel" aria-live="polite"></div>
      <p class="nebentext">Ob „Herr“, „Frau“ oder „Familie“, stellst du beim Kunden ein. Ohne Angabe steht dort „Sehr geehrte Damen und Herren“.</p>
      <button type="button" class="leise" id="mailstandard" style="padding-left:0">Ursprünglichen Text wiederherstellen</button></div></form>
    ${e.modus === 'test' ? '<div class="block" style="max-width:760px;margin-top:28px"><h2>Testmodus beenden</h2><p class="nebentext">Erst wenn alles passt und ihr ab jetzt echte Rechnungen schreiben wollt.</p><button id="echt">Echtbetrieb starten</button></div><div class="block" style="max-width:760px"><h2>Firmendaten und Kunden</h2><p class="nebentext">Eine neue Datendatei ersetzt den Kundenstamm. Das geht nur im Testmodus.</p><label class="knopf dateiwahl"><span>Neue Datendatei einlesen</span><input type="file" id="neueDaten" accept=".rechnungsdaten"></label></div>'
    : e.zurueckInTest ? '<div class="block" style="max-width:760px;margin-top:28px"><h2>Echtbetrieb</h2><p class="nebentext">Solange noch keine echte Rechnung fertig ist, geht es zurück in den Testmodus.</p><button id="zurueck">Zurück in den Testmodus</button></div>' : ''}`;
  inhalt.insertAdjacentHTML('beforeend', `<div class="block" style="max-width:760px;margin-top:28px"><h2>Programm</h2><p class="nebentext" id="versionstext" role="status">Version ${esc(e.version)}</p><button id="nachsehen">Nach neuer Version suchen</button></div>`);
  $('#nachsehen').onclick = sicher(async () => {
    const u = await api('GET', 'update?jetzt=1'); if (u.verfuegbar) zeigeUpdate(u);
    $('#versionstext').textContent = u.fehler || (u.verfuegbar ? `Version ${u.version}. Oben steht die neue Version ${u.verfuegbar} bereit.` : `Version ${u.version} ist aktuell.`);
  });
  if ($('#neueDaten')) $('#neueDaten').onchange = sicher(async (ev) => {
    const feld = ev.target, datei = feld.files[0]; feld.value = '';
    if (!datei || !await frage('Firmendaten und Kunden neu einlesen?', 'Firmendaten und Kundenstamm werden durch den Stand aus der Datei ersetzt. Alle Testrechnungen werden gelöscht.', 'Neu einlesen')) return;
    const neu = await leseDatenEin(datei); vorDemVerlassen = null; zeigeFirma(neu); location.hash = '#/rechnungen'; melde(`${neu.fahrzeuge} Fahrzeuge eingelesen.`);
  });
  const felder = $('form', inhalt).elements;
  const zeigePapier = () => { $('#ausrichten').hidden = felder.papier.value !== 'vorgedruckt'; };
  zeigePapier();
  ordnerbaum($('#ordnerbaum'), e);
  if ($('#echt')) $('#echt').onclick = echtbetriebDialog;
  if ($('#zurueck')) $('#zurueck').onclick = sicher(() => wechsle({ aktion: 'test' }, 'Testmodus ist wieder an.'));
  // jedes Feld für sich: ein Fehler bleibt samt Eingabe beim Feld stehen
  let letzte = Promise.resolve();
  const speichere = async (feld) => {
    const label = feld.closest('label');
    try {
      Object.assign(e, await api('PUT', 'einstellungen', { [feld.name]: feld.value }));
      feld.value = e[feld.name]; feld.removeAttribute('aria-invalid'); $('.feldfehler', label)?.remove();
      melde('Einstellung gespeichert.');
    } catch (f) {
      feld.setAttribute('aria-invalid', 'true'); $('.feldfehler', label)?.remove(); melde('');
      label.insertAdjacentHTML('beforeend', `<span class="feldfehler" role="alert">Nicht gespeichert: ${esc(f.message)}</span>`);
      if (!feld.isConnected) melde(`Nicht gespeichert: ${f.message}`, true);
    }
  };
  for (const feld of felder) {
    feld.onchange = () => { if (feld.name === 'papier') zeigePapier(); letzte = letzte.then(() => speichere(feld)); };
    if (feld.matches('input')) feld.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); feld.blur(); } };
  }
  // E-Mail-Vorlage: Vorschau beim Tippen, Knöpfe fügen an der Schreibmarke ein
  const betreff = felder.mailBetreff, text = felder.mailText;
  const zeigeBeispiel = () => {
    const fuelle = (t) => esc(t).replace(/\{(\w+)\}/g, (alles, n) => { const f = Object.keys(e.mailBeispiel).find((x) => x.toLowerCase() === n?.toLowerCase()); return f ? `<mark>${esc(e.mailBeispiel[f])}</mark>` : alles; });
    $('.mailbeispiel').innerHTML = `<strong>${fuelle(betreff.value)}</strong><div>${fuelle(text.value)}</div>`;
  };
  let ziel = text, eingefuegt = false; // Einfügen per Knopf löst beim Verlassen kein eigenes change aus
  for (const f of [betreff, text]) { f.addEventListener('focus', () => { ziel = f; }); f.addEventListener('blur', () => { if (eingefuegt) { eingefuegt = false; f.onchange(); } }); f.addEventListener('input', zeigeBeispiel); f.addEventListener('change', () => letzte.then(zeigeBeispiel)); }
  zeigeBeispiel();
  $('.platzhalter').onmousedown = (ev) => ev.preventDefault(); // das Feld behält die Schreibmarke
  $('.platzhalter').onclick = (ev) => {
    const b = ev.target.closest('[data-platz]'); if (!b) return;
    ziel.focus(); ziel.setRangeText(b.dataset.platz, ziel.selectionStart, ziel.selectionEnd, 'end'); zeigeBeispiel(); eingefuegt = true;
  };
  $('#mailstandard').onclick = sicher(async () => {
    if (!await frage('Ursprünglichen Text wiederherstellen?', 'Dein eigener Betreff und Text gehen dabei verloren.', 'Wiederherstellen')) return;
    for (const f of [betreff, text]) { f.value = e.mailStandard[f.name]; f.onchange(); }
    zeigeBeispiel();
  });
  $('form', inhalt).onsubmit = (ev) => ev.preventDefault();
  vorDemVerlassen = () => { document.activeElement?.blur(); return letzte; };
}

// ---------- Seitenwechsel
const lade = sicher(async () => {
  const v = vorDemVerlassen; vorDemVerlassen = null;
  if (v) await v();
  const [, seite = 'rechnungen', id] = location.hash.split('/');
  document.querySelectorAll('nav a').forEach((a) => { if (a.hash === `#/${['rechnung', 'neu'].includes(seite) ? 'rechnungen' : seite}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  if (dialog.open) dialog.close();
  if ($('#meldung button')) $('#meldung').textContent = ''; // rückgängig geht nur auf derselben Seite
  scrollTo(0, 0);
  await ({ neu: seiteNeu, kunden: seiteKunden, einstellungen: seiteEinstellungen, rechnung: () => seiteRechnung(Number(id)) }[seite] || seiteListe)();
});
addEventListener('beforeunload', (e) => { if ($('#stand')?.textContent.startsWith('Wird')) e.preventDefault(); });
sicher(async () => {
  const e = await api('GET', 'einstellungen');
  if (!e.firma) return seiteEinrichten();
  zeigeFirma(e); zeigeModus(e); addEventListener('hashchange', lade); lade();
  zeigeUpdate(await api('GET', 'update'));
  setInterval(async () => zeigeUpdate(await api('GET', 'update').catch(() => ({}))), 3600e3); // das Fenster bleibt oft tagelang offen
})();
