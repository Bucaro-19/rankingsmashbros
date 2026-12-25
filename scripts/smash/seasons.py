"""Select the weekly capture window and verify a completed annual archive."""
import argparse
from datetime import date, datetime, timedelta
import json
import re
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from discover import SEASON_ZONE, season_timestamp

FIRST_YEAR = 2026
MAX_BYTES = 32 * 1024 * 1024


def archive_path(year):
    if type(year) is not int or not FIRST_YEAR <= year <= 9998:
        raise ValueError('Año de temporada inválido.')
    return f'data/season-{year}.json'


def final_cut(cut, year):
    return (cut.get('seasonYear') == year
            and cut.get('seasonLabel') == f'01/01/{year} – 31/12/{year}'
            and int(datetime.fromisoformat(cut['generatedAt'].replace('Z', '+00:00')).timestamp())
            >= season_timestamp(f'{year + 1}-01-01'))


def read_public(base, path, *, optional=False):
    request = Request(f'{base.rstrip("/")}/{path}', headers={'Cache-Control': 'no-cache'})
    try:
        with urlopen(request, timeout=20) as response:
            body = response.read(MAX_BYTES + 1)
    except HTTPError as error:
        if optional and error.code == 404:
            return None
        raise
    if len(body) > MAX_BYTES:
        raise ValueError(f'{path} excede el tamaño permitido.')
    return body


def window(today, live_year, *, archived=False, start_override=''):
    archive_path(live_year)
    if live_year > today.year or today.year - live_year > 1:
        raise ValueError('El año del corte público no coincide con esta transición.')
    closing = live_year < today.year and not archived
    year = live_year if closing else today.year
    start = date(year, 1, 1)
    if start_override:
        override = date.fromisoformat(start_override)
        if not closing and override.year == year:
            start = override
    end = date(today.year, 1, 1) if closing else today + timedelta(days=1)
    if start >= end:
        raise ValueError('La ventana de temporada todavía no empieza.')
    return {
        'start': start.isoformat(), 'end': end.isoformat(),
        'close_year': str(year) if closing else '',
        'opening': str(year > live_year).lower(),
    }


def production_window(base, today, start_override):
    from deploy import validate_public_data

    live_bytes = read_public(base, 'data/public.json')
    live = json.loads(live_bytes)
    validate_public_data(live)
    year = live['seasonYear']
    planned = window(today, year, start_override=start_override)
    if not planned['close_year']:
        return planned, live_bytes
    archive = read_public(base, archive_path(year), optional=True)
    if archive is None:
        return planned, live_bytes
    if archive != live_bytes or not final_cut(live, year):
        raise ValueError('El corte final archivado no coincide con el corte vigente.')
    return window(today, year, archived=True, start_override=start_override), live_bytes


def check_capture(capture, start, end, close_year=None):
    bounds = capture['season']
    first, last = season_timestamp(start), season_timestamp(end)
    if bounds['startInclusive'] != first or not first < bounds['endExclusive'] <= last:
        raise ValueError('La captura no pertenece a la ventana de publicación.')
    if close_year is not None:
        generated = datetime.fromisoformat(capture['generatedAt'].replace('Z', '+00:00'))
        if (start != f'{close_year}-01-01' or end != f'{close_year + 1}-01-01'
                or bounds['endExclusive'] != last or generated.timestamp() < last):
            raise ValueError('El cierre necesita una captura del año completo tomada después de medianoche.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    plan = commands.add_parser('plan')
    plan.add_argument('site')
    plan.add_argument('--start-override', default='')
    plan.add_argument('--previous', type=Path, required=True)
    check = commands.add_parser('check-capture')
    check.add_argument('capture', type=Path)
    check.add_argument('--start', required=True)
    check.add_argument('--end', required=True)
    check.add_argument('--close-year', type=int)
    args = parser.parse_args()
    if args.command == 'plan':
        planned, live = production_window(args.site, datetime.now(SEASON_ZONE).date(), args.start_override)
        args.previous.parent.mkdir(parents=True, exist_ok=True)
        args.previous.write_bytes(live)
        for key, value in planned.items():
            print(f'{key}={value}')
    else:
        check_capture(json.loads(args.capture.read_text()), args.start, args.end, args.close_year)


if __name__ == '__main__':
    main()
