import ftplib
import json
from datetime import date
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from deploy import deploy
from discover import season_timestamp
from seasons import check_capture, production_window, window
from rank import main as rank_main
from test_rank import fixture as ranking_fixture
from test_seo import fixture, SITE


class SeasonTests(unittest.TestCase):
    def test_december_window_stops_at_new_year_local_midnight(self):
        self.assertEqual(window(date(2026, 12, 31), 2026), {
            'start': '2026-01-01', 'end': '2027-01-01', 'close_year': '', 'opening': 'false',
        })
        self.assertEqual(season_timestamp('2027-01-01'), 1798783200)

    def test_year_transition_closes_first_and_opens_when_the_archive_matches(self):
        cut = self.closed_cut()
        body = json.dumps(cut).encode()
        for archive in (None, body):
            with self.subTest(archived=bool(archive)), patch('seasons.read_public', side_effect=[body, archive]):
                plan, previous = production_window('https://example.test', date(2027, 1, 3), '2026-01-01')
                expected = ('2026-01-01', '2027-01-01', '2026', 'false') if archive is None else (
                    '2027-01-01', '2027-01-04', '', 'true')
                self.assertEqual(tuple(plan.values()), expected)
                self.assertEqual(previous, body)
        with patch('seasons.read_public', side_effect=[body, body + b' ']):
            with self.assertRaisesRegex(ValueError, 'no coincide'):
                production_window('https://example.test', date(2027, 1, 3), '')

    def test_only_a_full_capture_taken_after_the_boundary_can_close_2026(self):
        start, end = '2026-01-01', '2027-01-01'
        capture = {'season': {'startInclusive': season_timestamp(start), 'endExclusive': season_timestamp(end)},
                   'generatedAt': '2027-01-01T06:00:00Z'}
        check_capture(capture, start, end, 2026)
        capture['generatedAt'] = '2027-01-01T05:59:59Z'
        with self.assertRaisesRegex(ValueError, 'después de medianoche'):
            check_capture(capture, start, end, 2026)
        with self.assertRaisesRegex(ValueError, 'ventana'):
            check_capture(capture, '2027-01-01', '2027-01-04')

    def test_opening_an_empty_season_leaves_no_ranking_to_publish(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source = root / 'capture.json'
            output = root / 'ranking.json'
            for keep_one_event in (False, True):
                with self.subTest(keep_one_event=keep_one_event):
                    capture = ranking_fixture()
                    if keep_one_event:
                        first = capture['events'][0]['id']
                        capture['events'] = capture['events'][:1]
                        capture['sets'] = {sid: match for sid, match in capture['sets'].items() if match['event']['id'] == first}
                    else:
                        capture['events'], capture['sets'] = [], {}
                    source.write_text(json.dumps(capture))
                    with patch('sys.argv', ['rank.py', str(source), str(output), '--wait-if-empty']):
                        self.assertEqual(rank_main(), 3)
                    self.assertFalse(output.exists())

    def test_archive_is_written_after_live_cut_and_cannot_be_replaced(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder)
            fixture(source)
            archive = 'data/season-2026.json'
            live = 'data/public.json'
            body = json.dumps(self.closed_cut()).encode()
            (source / live).write_bytes(body)
            files = {live: (SITE / live).read_bytes()}
            ftp = Mock()

            def retrieve(command, callback):
                name = command.removeprefix('RETR ')
                if name not in files:
                    raise ftplib.error_perm('550 Missing')
                callback(files[name])

            def rename(temporary, destination):
                if destination == archive:
                    self.assertEqual(files[live], body)
                files[destination] = files.pop(temporary)

            ftp.retrbinary.side_effect = retrieve
            ftp.storbinary.side_effect = lambda command, file: files.update({command.removeprefix('STOR '): file.read()})
            ftp.rename.side_effect = rename
            ftp.delete.side_effect = lambda name: files.pop(name, None)

            with patch('deploy.FILES', ('index.html', live)), patch.dict('os.environ', {'SMASH_FTP_DIR': '.'}):
                deploy(ftp, source, close_season=2026)
                self.assertEqual(files[live], files[archive])
                ftp.rename.reset_mock()
                deploy(ftp, source, close_season=2026)
                deploy(ftp, source, assets_only=True)
                self.assertNotIn(archive, [call.args[1] for call in ftp.rename.call_args_list])
                self.assertEqual(files[archive], body)
                self.assertEqual(files[live], body)

                newer = self.closed_cut()
                newer['generatedAt'] = newer['localRanking']['generatedAt'] = '2027-01-02T12:23:00Z'
                (source / live).write_text(json.dumps(newer))
                with self.assertRaisesRegex(ValueError, 'otra huella'):
                    deploy(ftp, source, close_season=2026)
                self.assertEqual(files[archive], body)
                self.assertEqual(files[live], body)

    @staticmethod
    def closed_cut():
        cut = json.loads((SITE / 'data/public.json').read_text())
        for view in (cut, cut['localRanking']):
            view['generatedAt'] = '2027-01-01T12:23:00Z'
            view['seasonLabel'] = '01/01/2026 – 31/12/2026'
        return cut
