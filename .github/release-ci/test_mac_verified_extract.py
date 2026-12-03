import importlib.util
import io
import stat
import unittest
import zipfile
from pathlib import Path

spec = importlib.util.spec_from_file_location('extract', Path(__file__).with_name('mac_verified_extract.py'))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


def archive(entries):
    data = io.BytesIO()
    with zipfile.ZipFile(data, 'w') as z:
        for name, kind, value in entries:
            info = zipfile.ZipInfo(name)
            info.create_system = 3
            info.external_attr = (kind << 16)
            z.writestr(info, value)
    data.seek(0)
    return zipfile.ZipFile(data)


class Validation(unittest.TestCase):
    def check_bad(self, entries):
        with archive(entries) as z, self.assertRaises((ValueError, zipfile.BadZipFile)):
            m.inspect(z)

    def test_framework_symlinks(self):
        entries = [('Autark.app/Contents/MacOS/Autark', stat.S_IFREG | 0o755, b'not executable test data'),
                   ('Autark.app/Contents/Frameworks/F.framework/Versions/A/F', stat.S_IFREG | 0o755, b'data'),
                   ('Autark.app/Contents/Frameworks/F.framework/Versions/Current', stat.S_IFLNK | 0o777, b'A'),
                   ('Autark.app/Contents/Frameworks/F.framework/F', stat.S_IFLNK | 0o777, b'Versions/Current/F')]
        with archive(entries) as z:
            result = m.inspect(z)
            self.assertEqual(len(result), 4)
            self.assertEqual(result[-1][3], 'Versions/Current/F')

    def test_invalid_paths(self):
        for path in ['/Autark.app/a', 'Autark.app/../a', '__MACOSX/a', 'Other.app/a']:
            with self.subTest(path=path): self.check_bad([(path, stat.S_IFREG, b'')])

    def test_backslash(self):
        with self.assertRaises(ValueError): m.parts_of('Autark.app/a\\b')

    def test_collisions(self):
        for a,b in [('Autark.app/a','Autark.app/A'), ('Autark.app/é/x','Autark.app/e\u0301/y'), ('Autark.app/a','Autark.app/a/b')]:
            with self.subTest(a=a,b=b): self.check_bad([(a,stat.S_IFREG,b''),(b,stat.S_IFREG,b'')])

    def test_link_escape_and_descendants(self):
        self.check_bad([('Autark.app/link',stat.S_IFLNK,b'../../outside')])
        self.check_bad([('Autark.app/link',stat.S_IFLNK,b'/outside')])
        self.check_bad([('Autark.app/link',stat.S_IFLNK,b'foo'),('Autark.app/link/file',stat.S_IFREG,b'')])

    def test_special_and_limits(self):
        self.check_bad([('Autark.app/a',stat.S_IFIFO,b'')])
        old = m.MAX_TOTAL
        try:
            m.MAX_TOTAL = 1
            self.check_bad([('Autark.app/a',stat.S_IFREG,b'ab')])
        finally: m.MAX_TOTAL = old


if __name__ == '__main__': unittest.main()

