import pathlib
import sys
import unittest
from unittest.mock import patch

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path[:0] = [
    str(ROOT / 'sharing'),
    str(ROOT / 'deploy/leon-home/files/usr/local/lib/leon-overview'),
]
import movie_stream
from leon_home.contracts import FILES


class MovieStreamReleaseTests(unittest.TestCase):
    def test_the_release_and_the_service_make_room_for_the_converter(self):
        self.assertIn('app/movie_stream.py', FILES)
        unit = (ROOT / 'sharing/units/leon-overview.service').read_text()
        self.assertIn('CacheDirectory=leon-overview\n', unit)
        self.assertEqual(movie_stream.CACHE.parent, pathlib.Path('/var/cache/leon-overview'))

    def test_without_ffmpeg_nothing_is_offered(self):
        with patch.object(movie_stream.shutil, 'which', return_value=None):
            self.assertFalse(movie_stream.available())

    def test_only_sound_is_ever_converted(self):
        arguments = movie_stream.command('/m.mkv', pathlib.Path('/x'), 'h264', [('dts', 'spa')])
        self.assertEqual(arguments[arguments.index('-c:v') + 1], 'copy')
        self.assertEqual(arguments[arguments.index('-c:a:0') + 1], 'aac')


if __name__ == '__main__':
    unittest.main()
