"""Publica solo los archivos de Smash GT; sustituye cada archivo al terminar su subida."""
import argparse
import ftplib
import io
import json
import os
import re
import time
import uuid
from pathlib import Path
from collections import Counter, defaultdict
from seo import build_sitemap
from seasons import MAX_BYTES, archive_path, final_cut

FILES = ("feedback-data/.htaccess", "style.css", "arena.css", "podio.css", "top100.css", "instagram.css", "cuenta.css", "mi-torneo.css", "panel.css", "paginas.css", "analisis.css", "preparar.css", "torneos.css", "tops.css", "metodologia.css", "encuesta.css", "opiniones.css", "organizador.css", "top.css", "analisis-torneos.css",
         "instagram.js", "characters.js", "account-model.js", "premium.js", "laminas.js", "organizador.js", "torneos-model.js", "torneos.js", "tops.js", "agenda-franja.js", "agenda-franja.css", "analisis-model.js", "analisis.js", "frame-tools.js", "preparar.js", "mi-torneo.js", "cuenta.js", "podio.js", "top100.js", "assets/bienvenida-2027.mp4", "assets/bienvenida-2027.jpg", "bienvenida-2027.js", "app.js", "cabecera.js", "encuesta.js", "visita.js", "panel-model.js", "panel.js", "metodologia.js", "analisis-torneos.js", ".htaccess", "instagram.php", "instagram-sync.php", "database.php", "survey.php", "accounts.php", "visits.php", "stats.php", "premium.php", "organizador.php", "organizer-slides.php", "tops.php", "data/frame-facts-v1.json", "frame-facts.php", "analysis-context.php", "analisis.php", "ranking-import.php", "rival-import.php", "rival-sync-lib.php", "ranking-sync-lib.php", "bracket-store.php", "mi-torneo.php", "mi-torneo-live.php", "mi-torneo-api.php", "ranking-sync.php", "ranking-worker.php", "account-api.php", "oauth.php", "visita.php", "panel-api.php", "panel.php", "opiniones-acceso.php", "premium-api.php", "organizador-api.php", "top.php", "tops-api.php", "analisis-api.php", "recurrente-webhook.php", "encuesta.php", "opiniones.php", "cuenta.html", "analisis.html", "preparar.html", "instagram.html", "torneos.html", "tops.html", "terminos.html", "reembolsos.html", "index.html", "metodologia.html",
         "analisis-torneos.html", "data/analisis-torneos.json", "analisis-top20.html", "analisis-top20.css",
         "analisis-top20.js", "data/analisis-top20.json", "data/public.json")
# Explicitly scoped character assets, before the atomic public-data replacement.
ASSET_ROOT = Path(__file__).resolve().parents[2] / "ranking-smash-ultimate/assets/characters"
CHARACTER_FILES = tuple("assets/characters/" + path.name for path in sorted(ASSET_ROOT.glob("*.png"))
                        if re.fullmatch(r"[a-z0-9_]+-(icon|portrait)\.png", path.name))
SILHOUETTE_FILES = tuple("assets/siluetas/" + path.name for path in sorted((ASSET_ROOT.parent / "siluetas").glob("*.webp")))
FILES = FILES[:-1] + ("assets/characters/.htaccess", "assets/instagram/.htaccess") + CHARACTER_FILES + SILHOUETTE_FILES + ('assets/smash-gt-social.jpg', 'assets/rsb-logo-gt-oscuro.svg', 'assets/rsb-mark.svg', 'favicon.svg', 'favicon-16.png', 'favicon-32.png', 'favicon-48.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'site.webmanifest', 'pagos-en-pausa.txt', 'robots.txt', 'sitemap.xml') + FILES[-1:]
HASH_PATTERN = re.compile(r"\$2y\$(?:10|11|12|13|14)\$[./0-9A-Za-z]{53}")


def validate_public_data(data, *, local=False):
    counts = data.get("counts") or {}
    players = data.get("players")
    events = data.get("events")
    if (data.get("schemaVersion") not in (2, 3) or data.get("status") != ("local_pilot" if local else "international_pilot")
            or data.get("rankingComputed") is not True or not isinstance(players, list)
            or not players or counts.get("players") != len(players)
            or any(not isinstance(player, dict) or not isinstance(player.get("id"), str)
                   or player.get("rank") != index for index, player in enumerate(players, 1))
            or len({player["id"] for player in players}) != len(players)
            or (data.get("rankingCoverage") == "all_eligible" and
                (counts.get("eligiblePlayers") != len(players) or counts.get("top100") != min(100, len(players))))
            or not isinstance(counts.get("events"), int) or counts["events"] < 1
            or not isinstance(counts.get("sets"), int) or counts["sets"] < 1
            or not isinstance(events, list) or len(events) != counts["events"]
            or not all(isinstance(event, dict) and isinstance(event.get("validSets"), int)
                       and event["validSets"] > 0 and isinstance(event.get("name"), str)
                       and isinstance(event.get("activePlayers"), int) for event in events)
            or sum(event["validSets"] for event in events) != counts["sets"]):
        raise ValueError("Se requiere una clasificación coherente y completa con eventos internacionales antes de publicar.")


    validate_activity(data)
    validate_mains(data)
    if local and (data.get('rankingScope') != 'guatemala' or 'localRanking' in data
                  or any(e.get('country') != 'GT' for e in events)
                  or any(m.get('country') != 'GT' for m in data.get('results', []))):
        raise ValueError('La vista local solo puede contener eventos y sets de Guatemala.')
    if 'localRanking' in data:
        view = data['localRanking']
        if not isinstance(view, dict):
            raise ValueError('Vista local inválida.')
        validate_public_data(view, local=True)
        if (data.get('rankingScope') != 'combined'
                or any(view.get(k) != data.get(k) for k in ('generatedAt', 'seasonYear', 'seasonLabel', 'methodVersion', 'eligibilityRules'))
                or {e['id'] for e in view['events']} != {e['id'] for e in events if e.get('country') == 'GT'}):
            raise ValueError('Las dos vistas deben usar el mismo corte, reglas y eventos locales.')


def validate_mains(data):
    if data.get('schemaVersion') != 3:
        return
    try:
        if not isinstance(data['characterCapturedAt'], str): raise ValueError()
        for p in data['players']:
            mains, coverage = p['mains'], p['mainCoverage']
            if not isinstance(mains, list): raise ValueError()
            if any(not isinstance(m['characterId'], str) or not isinstance(m['name'], str)
                   or not m['name'].strip() or type(m['games']) is not int or m['games'] < 1 for m in mains): raise ValueError()
            if len({m['characterId'] for m in mains}) != len(mains): raise ValueError()
            if mains != sorted(mains, key=lambda m: (-m['games'], m['characterId'])): raise ValueError()
            if any(type(coverage[k]) is not int or coverage[k] < 0 for k in
                   ('setsQueried','setsWithSelections','gamesWithSelections','ambiguousGames')): raise ValueError()
            if coverage['setsQueried'] != p['sets'] or coverage['setsWithSelections'] > p['sets']: raise ValueError()
            if sum(m['games'] for m in mains) != coverage['gamesWithSelections']: raise ValueError()
    except (KeyError, TypeError, ValueError):
        raise ValueError('Personajes o cobertura incoherentes; no publicar.') from None


def validate_activity(data):
    """Optional for legacy cuts; new ledgers must reconcile with published sets."""
    if not any('activity' in p for p in data['players']):
        return
    def require(condition):
        if not condition:
            raise ValueError("Actividad incoherente")

    try:
        events = {e['id']: e for e in data['events']}
        records = defaultdict(lambda: defaultdict(Counter))
        seen = set()
        for match in data['results']:
            require(match['id'] not in seen)
            seen.add(match['id'])
            require(match['eventId'] in events and len(match['playerIds']) == 2)
            require(len(set(match['playerIds'])) == 2)
            for pid, outcome in zip(match['playerIds'], ('wins', 'losses')):
                records[pid][match['eventId']][outcome] += 1
        for player in data['players']:
            activity = player['activity']
            ledger = activity['events']
            require(len(ledger) == player['events'] == len({e['id'] for e in ledger}))
            require({e['id'] for e in ledger} == set(records[player['id']]))
            for event in ledger:
                require(event['id'] in events)
                for outcome in ('wins', 'losses'):
                    require(type(event[outcome]) is int and event[outcome] >= 0)
                    require(event[outcome] == records[player['id']][event['id']][outcome])
            require(sum(e['wins'] for e in ledger) == player['wins'])
            require(sum(e['losses'] for e in ledger) == player['losses'])
            require(player['sets'] == player['wins'] + player['losses'])
            require(activity['months'] == sorted({events[e['id']]['date'][:7] for e in ledger}))
    except (KeyError, TypeError, ValueError):
        raise ValueError('La actividad debe coincidir con los torneos, sets y totales del jugador.') from None

def validate_study_data(data):
    if (data.get("schemaVersion") != 1 or data.get("status") != "simulacion_sin_cambio_de_regla"
            or not isinstance(data.get("baselineVerifiedAsOf"), str)
            or not isinstance(data.get("smallEvents"), list) or not isinstance(data.get("scenarios"), dict)
            or not all(key in data["scenarios"] for key in ("pointsException", "min24", "min16"))):
        raise ValueError("Se requiere un estudio completo de torneos pequeños antes de publicar.")


def validate_top20_study(data):
    def require(condition):
        if not condition:
            raise ValueError('Estudio inconsistente')

    try:
        count = data['counts']['players']
        require(data['schemaVersion'] == 1 and data['status'] == 'study_not_adopted')
        require(isinstance(data['cut'], str) and isinstance(count, int) and count >= 20)
        require(data['sensitivityEventCount'] == data['counts']['events'])
        base = data['scenarios']['none']['players']
        ids = {p['id'] for p in base}
        require(len(ids) == count)
        require([p['rank'] for p in data['profiles']] == list(range(1, 21)))
        require([p['id'] for p in data['profiles']] == [p['id'] for p in base[:20]])
        for name in ('none', 'events', 'months'):
            rows = data['scenarios'][name]['players']
            require(len(rows) == count and {p['id'] for p in rows} == ids)
            require([p['rank'] for p in rows] == list(range(1, count + 1)))
            require(all(0 <= p['bonus'] <= 30 and p['points'] == p['basePoints'] + p['bonus'] for p in rows))
        require(all(p['bonus'] == 0 and p['baseRank'] == p['rank'] for p in base))
        for p in data['profiles']:
            require(len(p['sensitivity']['scenarios']) == data['sensitivityEventCount'])
            require(sum(e['wins'] for e in p['eventLedger']) == p['wins'])
            require(sum(e['losses'] for e in p['eventLedger']) == p['losses'])
    except (KeyError, TypeError, ValueError):
        raise ValueError('El estudio del top 20 está incompleto o mezcla escenarios incompatibles.') from None


def require_sql_survey(source):
    # Production stores survey answers in SQL. A checkout that still has the file-backed pages
    # (an old branch or a revert) must never be published: answers would go to a frozen file and
    # those already in SQL would vanish from the private panel.
    marker = '<meta name="smash-survey-storage" content="sql">'
    for page in ("encuesta.php", "opiniones.php"):
        text = (source / page).read_text(encoding="utf-8")
        if marker not in text or "require_once __DIR__ . '/survey.php';" not in text or "respuestas-2026" in text:
            raise ValueError("Esta versión de " + page + " no usa la encuesta en SQL; no se publica.")


def read_live_agenda(ftp):
    """Optional SEO input only: never upload, delete or fall back to the agenda in Git."""
    body = io.BytesIO()
    oversized = False
    def receive(chunk):
        nonlocal oversized
        if oversized:
            return
        if body.tell() + len(chunk) > 512 * 1024:
            # Finish RETR without buffering more: an exception in the callback could
            # leave its final FTP response pending and break subsequent asset uploads.
            oversized = True
            return
        body.write(chunk)
    try:
        ftp.retrbinary('RETR data/agenda.json', receive)
        if oversized:
            return None
        return json.loads(body.getvalue())
    except ftplib.all_errors + (ValueError, RecursionError):
        return None


def pending_archive(ftp, source, data, year):
    name = archive_path(year)
    validate_public_data(data)
    if 'localRanking' not in data or not final_cut(data, year):
        raise ValueError('El archivo anual requiere el cierre validado de las dos vistas.')
    body = (source / 'data/public.json').read_bytes()
    if len(body) > MAX_BYTES:
        raise ValueError('El archivo anual excede el tamaño permitido.')
    saved = io.BytesIO()

    def receive(chunk):
        if saved.tell() + len(chunk) > MAX_BYTES:
            raise ValueError('El archivo anual existente excede el tamaño permitido.')
        saved.write(chunk)
    try:
        ftp.retrbinary('RETR ' + name, receive)
    except ftplib.error_perm as error:
        if not str(error).startswith('550') or saved.tell():
            raise
        return name, body
    if saved.getvalue() != body:
        raise ValueError('El cierre anual ya existe con otra huella.')
    return None


def upload(ftp, name, stream):
    temporary = name + "." + uuid.uuid4().hex + ".tmp"
    try:
        ftp.storbinary("STOR " + temporary, stream)
        ftp.rename(temporary, name)
    except Exception:
        print(f"FTP: no se confirmó {name}.", flush=True)
        try:
            ftp.delete(temporary)
        except ftplib.all_errors:
            pass
        raise


def deploy(ftp, source, *, assets_only=False, admin_hash=None, completed=None, close_season=None):
    if assets_only and close_season is not None:
        raise ValueError('El cierre requiere publicar el corte final.')
    if completed is None:
        completed = set()
    # FTP credentials must have the same root as the existing portfolio workflow.
    # No deletion or recursive synchronization of the site's root.
    # SMASH_FTP_DIR selects the site folder below the FTP root; "." publishes at the root itself.
    remote = os.environ.get("SMASH_FTP_DIR") or "ranking-smash-ultimate"
    if not re.fullmatch(r"\.|[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*", remote) or ".." in remote.split("/"):
        raise ValueError("SMASH_FTP_DIR inválido.")
    if remote != ".":
        try:
            ftp.cwd(remote)
        except ftplib.error_perm as error:
            if not str(error).startswith("550"):
                raise
            ftp.mkd(remote)
            ftp.cwd(remote)
    # Assets-only must never date the live pages using the older JSON in Git.
    if assets_only:
        body = io.BytesIO()
        def receive(chunk):
            if body.tell() + len(chunk) > 32 * 1024 * 1024:
                raise ValueError('SEO: el corte remoto supera 32 MiB.')
            body.write(chunk)
        ftp.retrbinary('RETR data/public.json', receive)
        data = json.loads(body.getvalue())
    else:
        data = json.loads((source / 'data/public.json').read_text(encoding='utf-8'))
    archive = pending_archive(ftp, source, data, close_season) if close_season is not None else None
    # The agenda belongs to its own workflow, even during a full ranking deployment.
    # Its absence is optional; the ranking's required dates still fail before any upload.
    sitemap = build_sitemap(source, data, agenda=read_live_agenda(ftp))
    try:
        ftp.cwd("data")
    except ftplib.error_perm as error:
        if not str(error).startswith("550"):
            raise
        ftp.mkd("data")
        ftp.cwd("data")
    ftp.cwd("..")
    try:
        ftp.cwd("feedback-data")
    except ftplib.error_perm as error:
        if not str(error).startswith("550"):
            raise
        ftp.mkd("feedback-data")
        ftp.cwd("feedback-data")
    if admin_hash and 'feedback-data/admin-auth.php' not in completed:
        temporary = "admin-auth.php." + uuid.uuid4().hex + ".tmp"
        try:
            config = ("<?php\nreturn '" + admin_hash + "';\n").encode()
            ftp.storbinary("STOR " + temporary, io.BytesIO(config))
            ftp.rename(temporary, "admin-auth.php")
            completed.add('feedback-data/admin-auth.php')
        except Exception:
            try:
                ftp.delete(temporary)
            except ftplib.all_errors:
                pass
            raise
    ftp.cwd("..")
    for directory in ("assets", "assets/characters", "assets/instagram", "assets/siluetas"):
        try:
            ftp.mkd(directory)
        except ftplib.error_perm as error:
            if not str(error).startswith("550"):
                raise
    for name in FILES[:-1] if assets_only else FILES:
        if name == 'sitemap.xml' or name in completed:
            continue  # The sitemap goes last. Reconnects resume after confirmed renames.
        with (source / name).open("rb") as file:
            upload(ftp, name, file)
        completed.add(name)
    if archive is not None:
        name, body = archive
        upload(ftp, name, io.BytesIO(body))
    upload(ftp, 'sitemap.xml', io.BytesIO(sitemap))


def publish(source, *, assets_only, admin_hash, close_season=None):
    # Checkpoints live only for this execution and only after the server acknowledges a rename.
    completed = set()
    max_attempts = 4 if assets_only else 1
    transient = (TimeoutError, ConnectionError, EOFError, ftplib.error_temp)
    for attempt in range(1, max_attempts + 1):
        phase = "conexión"
        try:
            with ftplib.FTP(timeout=45) as ftp:
                ftp.connect(os.environ["FTP_SERVER"], 21)
                phase = "autenticación"
                ftp.login(os.environ["FTP_USERNAME"], os.environ["FTP_PASSWORD"])
                phase = "subida"
                deploy(ftp, source, assets_only=assets_only, admin_hash=admin_hash, completed=completed, close_season=close_season)
                ftp.quit()
            return
        except (ftplib.Error, OSError, EOFError, ValueError) as error:
            if attempt == max_attempts or not isinstance(error, transient):
                raise SystemExit(f"Publicación incompleta durante {phase}: {type(error).__name__}: {error}. No se eliminó el contenido anterior.") from None
            print(f"FTP: {type(error).__name__} durante {phase}. Reconexión {attempt}/{max_attempts - 1}, {len(completed)} archivos confirmados.", flush=True)
            time.sleep(attempt)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets-only", action="store_true", help="Publicar la página sin sustituir el corte de datos")
    parser.add_argument("--close-season", type=int, help="Guardar una copia inmutable del corte final del año indicado")
    args = parser.parse_args()
    if args.assets_only and args.close_season is not None:
        parser.error('--close-season requiere publicar el corte final.')
    source = Path(__file__).resolve().parents[2] / "ranking-smash-ultimate"
    try:
        validate_study_data(json.loads((source / "data/analisis-torneos.json").read_text()))
        validate_top20_study(json.loads((source / "data/analisis-top20.json").read_text()))
    except (OSError, json.JSONDecodeError, ValueError) as error:
        raise SystemExit(str(error)) from None
    if not args.assets_only:
        data = json.loads((source / "data/public.json").read_text())
        try:
            validate_public_data(data)
        except ValueError as error:
            raise SystemExit(str(error)) from None
    for name in FILES[:-1] if args.assets_only else FILES:
        if not (source / name).is_file():
            raise SystemExit("Faltan archivos de publicación.")
    try:
        require_sql_survey(source)
    except ValueError as error:
        raise SystemExit(str(error)) from None
    required = ("FTP_SERVER", "FTP_USERNAME", "FTP_PASSWORD")
    if not all(os.environ.get(name) for name in required):
        raise SystemExit("Faltan secretos de publicación.")
    admin_hash = os.environ.get("SMASH_FEEDBACK_ADMIN_HASH", "")
    if not HASH_PATTERN.fullmatch(admin_hash):
        raise SystemExit("Falta el hash de acceso al panel de opiniones o tiene un formato inválido.")
    publish(source, assets_only=args.assets_only, admin_hash=admin_hash, close_season=args.close_season)
    print("Smash GT publicado en su subcarpeta; " + ("corte de datos conservado." if args.assets_only else "datos reemplazados después de completar la subida."))


if __name__ == "__main__":
    main()
