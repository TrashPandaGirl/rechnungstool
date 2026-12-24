PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS einstellungen (name TEXT PRIMARY KEY, wert TEXT NOT NULL);
-- nr ist absichtlich nicht eindeutig: im bisherigen Kundenstamm sind Nummern mehrfach vergeben
CREATE TABLE IF NOT EXISTS kunden (
  id INTEGER PRIMARY KEY, nr TEXT NOT NULL, name TEXT NOT NULL,
  zusatz TEXT NOT NULL DEFAULT '', adresse TEXT NOT NULL DEFAULT '', ort TEXT NOT NULL DEFAULT '', land TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT '', kennzeichen TEXT NOT NULL DEFAULT '', erstzulassung TEXT NOT NULL DEFAULT '',
  fahrgestellnr TEXT NOT NULL DEFAULT '', motornr TEXT NOT NULL DEFAULT '', uid TEXT NOT NULL DEFAULT '', notiz TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '', anrede TEXT NOT NULL DEFAULT ''); -- anrede: Herr, Frau, Familie oder leer
-- bar = 1: Nummernkreis der Barrechnungen (27001/bar)
-- korrigiert_id: Entwurf, der beim Fertigstellen diese Rechnung ersetzt
-- nr IS NULL = Entwurf; daten enthält auch die Kundendaten zum Zeitpunkt der Rechnung
CREATE TABLE IF NOT EXISTS rechnungen (
  id INTEGER PRIMARY KEY, art TEXT NOT NULL CHECK (art IN ('rechnung', 'storno')), nr INTEGER, bar INTEGER NOT NULL DEFAULT 0,
  bezug_id INTEGER UNIQUE REFERENCES rechnungen(id), korrigiert_id INTEGER REFERENCES rechnungen(id), daten TEXT NOT NULL,
  erstellt_am TEXT NOT NULL DEFAULT (datetime('now', 'localtime')), fertig_am TEXT, UNIQUE (nr, bar));
-- fertige Rechnungen: Nummer und Art stehen fest, beim Korrigieren bleibt jede frühere Fassung erhalten
CREATE TABLE IF NOT EXISTS fassungen (id INTEGER PRIMARY KEY, rechnung_id INTEGER NOT NULL, daten TEXT NOT NULL,
  ersetzt_am TEXT NOT NULL DEFAULT (datetime('now', 'localtime')));
DROP TRIGGER IF EXISTS fertig_nicht_aendern;
CREATE TRIGGER fertig_nicht_aendern BEFORE UPDATE ON rechnungen
  WHEN OLD.nr IS NOT NULL AND (NEW.nr IS NOT OLD.nr OR NEW.bar IS NOT OLD.bar OR NEW.art IS NOT OLD.art OR NEW.bezug_id IS NOT OLD.bezug_id)
  BEGIN SELECT RAISE(ABORT, 'Fertige Rechnungen sind gesperrt'); END;
CREATE TRIGGER IF NOT EXISTS fassung_merken BEFORE UPDATE OF daten ON rechnungen WHEN OLD.nr IS NOT NULL AND NEW.daten IS NOT OLD.daten
  BEGIN INSERT INTO fassungen(rechnung_id, daten) VALUES(OLD.id, OLD.daten); END;
CREATE TRIGGER IF NOT EXISTS fertig_nicht_loeschen BEFORE DELETE ON rechnungen WHEN OLD.nr IS NOT NULL
  BEGIN SELECT RAISE(ABORT, 'Fertige Rechnungen sind gesperrt'); END;

-- Wo das PDF einer Rechnung liegt, auch wenn der Rechnungsordner später geändert wird
CREATE TABLE IF NOT EXISTS pdfs(rechnung_id INTEGER PRIMARY KEY, datei TEXT NOT NULL);
