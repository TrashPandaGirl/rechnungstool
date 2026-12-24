"""Einmaliger Import des Kundenstamms aus KFZ.xls (liest nur, ändert die Excel nicht).

    pip install xlrd
    python werkzeug/kunden_import.py ../KFZ.xls [--ersetzen]

--ersetzen: vorhandene Kunden durch den neuen Excel-Stand ersetzen (nur solange es keine Rechnungen gibt).
"""
import csv, re, sqlite3, sys
from pathlib import Path
import xlrd

HIER = Path(__file__).resolve().parent.parent
UID = re.compile(r"\b(ATU\d{8}|DE\d{9}|SI\d{8})\b")
FELDER = "nr name adresse ort land type kennzeichen erstzulassung fahrgestellnr motornr uid notiz".split()


def text(z):
    if z.ctype == xlrd.XL_CELL_NUMBER and z.value == int(z.value):
        return str(int(z.value))
    return re.sub(r"\s+", " ", str(z.value)).strip()


def erstzulassung(z, wb):
    if z.ctype == xlrd.XL_CELL_DATE:
        if 1900 <= z.value < 2100:  # Jahreszahl, die Excel als Datum anzeigt
            return str(int(z.value))
        d = xlrd.xldate_as_datetime(z.value, wb.datemode)
        fmt = wb.format_map[wb.xf_list[z.xf_index].format_key].format_str
        return d.strftime("%m/%Y") if fmt == "mmm-yy" and d.day == 1 else d.strftime("%d.%m.%Y")
    return text(z)


def main():
    quelle, ersetzen = Path(sys.argv[1]), "--ersetzen" in sys.argv
    wb = xlrd.open_workbook(quelle, formatting_info=True)
    blatt = wb.sheet_by_name("KUNDEN.XLS")
    kunden, pruefen = [], []
    for r in range(1, blatt.nrows):
        z = blatt.row(r)
        t = [text(c) for c in z]
        if not t[1]:
            continue
        k = dict(zip(("nr", "name", "adresse", "ort", "type", "kennzeichen"), t[:6]))
        k["erstzulassung"], k["fahrgestellnr"] = erstzulassung(z[6], wb), t[7]
        m = re.match(r"(?:(A|D)\s?-\s?)?(\d+)\s*(.*)", k["ort"])
        k["land"] = "Deutschland" if m and (m[1] == "D" or len(m[2]) >= 5) else ""
        if m:
            k["ort"] = f"{m[2]} {m[3]}".strip()
        # Spalten I bis N: Motornummer, dazwischen UID-Nummern und Bemerkungen
        rest = [w for w in t[7:14] if w]
        uids = [u for w in rest for u in UID.findall(w.replace("ATU ", "ATU"))]
        k["uid"] = uids[0] if uids else ""
        if UID.search(k["fahrgestellnr"]):
            k["fahrgestellnr"] = ""
        k["motornr"] = t[8] if re.fullmatch(r"(?=.*\d)[A-Z0-9. -]{6,}", t[8]) and not UID.search(t[8]) else ""
        k["notiz"] = "; ".join(w for w in t[8:14] if len(w) > 1 and not UID.search(w) and w != k["motornr"])
        kunden.append(k)
        def melde(was): pruefen.append((r + 1, k["nr"], k["name"], was))
        if len(set(uids)) > 1: melde(f"mehrere UID-Nummern: {', '.join(sorted(set(uids)))}")
        if k["ort"] and (not m or len(m[2]) not in (4, 5)): melde(f"PLZ/Ort prüfen: {k['ort']}")
        if not k["adresse"] or not k["ort"]: melde("Anschrift unvollständig")
        ez = k["erstzulassung"]
        jahr = re.search(r"(\d{4,})$", ez)
        if (jahr and not 1900 <= int(jahr[1]) <= 2030) or re.fullmatch(r"\d{5,}", ez): melde(f"Erstzulassung prüfen: {ez}")

    ordner = HIER / "daten"
    ordner.mkdir(exist_ok=True)
    db = sqlite3.connect(ordner / "rechnungen.db")
    db.executescript((HIER / "schema.sql").read_text("utf-8"))
    if db.execute("SELECT count(*) FROM kunden").fetchone()[0]:
        if not ersetzen:
            sys.exit("Es sind schon Kunden vorhanden. Zum Ersetzen --ersetzen angeben.")
        if db.execute("SELECT count(*) FROM rechnungen").fetchone()[0]:
            sys.exit("Es gibt bereits Rechnungen oder Entwürfe, der Kundenstamm wird nicht ersetzt.")
    with db:
        db.execute("DELETE FROM kunden")
        db.executemany(f"INSERT INTO kunden({','.join(FELDER)}) VALUES({','.join(':' + f for f in FELDER)})", kunden)
    db.close()
    with open(ordner / "import_pruefen.csv", "w", newline="", encoding="utf-8-sig") as f:
        csv.writer(f, delimiter=";").writerows([("Excel-Zeile", "Kunden-Nr.", "Name", "Hinweis"), *pruefen])
    print(f"{len(kunden)} Einträge importiert, {len(pruefen)} Hinweise in daten/import_pruefen.csv")


if __name__ == "__main__":
    main()
