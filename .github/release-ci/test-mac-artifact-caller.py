import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

spec = importlib.util.spec_from_file_location('caller', Path(__file__).with_name('mac-artifact-caller.py'))
caller = importlib.util.module_from_spec(spec)
spec.loader.exec_module(caller)


class CallerTest(unittest.TestCase):
    archive = b'fictional archive'
    blob = 'https://productionresultssa16.blob.core.windows.net/synthetic.zip?fixture=1'

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        digest = hashlib.sha256(self.archive).hexdigest()
        self.env = dict(GITHUB_REPOSITORY='teydra/OpenAutark', GITHUB_REPOSITORY_ID='17',
                        GITHUB_RUN_ID='42', UPLOAD_ID='99', UPLOAD_DIGEST=digest, GH_TOKEN='fixture',
                        GITHUB_SHA='a'*40, SOURCE_SHA='b'*40, RUNNER_TEMP=temp.name)
        self.artifact = dict(id=99, name='mac-staging-42-1-' + 'b'*40, expired=False,
                             digest='sha256:' + digest, size_in_bytes=len(self.archive),
                             workflow_run=dict(id=42, repository_id=17, head_repository_id=17,
                                               head_branch='main', head_sha='a'*40))
        self.base = 'https://api.github.com/repos/teydra/OpenAutark/actions/artifacts/99'

    def metadata(self):
        return io.BytesIO(json.dumps(self.artifact).encode())

    def host_metadata(self, *hosts):
        return io.BytesIO(json.dumps({'domains': {'actions': list(hosts) or [
            'productionresultssa16.blob.core.windows.net', '*.blob.core.windows.net',
        ]}}).encode())

    def redirect(self, target):
        return HTTPError(self.base + '/zip', 302, 'Found', {'Location': target}, io.BytesIO())

    def response(self, data):
        out = io.BytesIO(data)
        out.status = 200
        return out

    def run_caller(self, *replies, error=None):
        output = io.StringIO()
        with patch.dict(os.environ, self.env, clear=True), patch.object(caller, 'request', side_effect=replies) as request, contextlib.redirect_stdout(output):
            if error is None:
                caller.main()
                self.assertIn('verified', output.getvalue())
            else:
                with self.assertRaisesRegex(ValueError, error):
                    caller.main()
                self.assertEqual(output.getvalue(), '')
        self.assertEqual(list(self.directory.iterdir()), [])
        return request.call_args_list

    def test_exact_archive_and_no_forwarded_token(self):
        calls = self.run_caller(self.metadata(), self.host_metadata(), self.redirect(self.blob), self.response(self.archive))
        self.assertEqual([x.args[0] for x in calls], [self.base, 'https://api.github.com/meta', self.base+'/zip', self.blob])
        self.assertEqual(calls[0].args[1]['Authorization'], 'Bearer fixture')
        self.assertEqual(calls[1].args[1]['Authorization'], 'Bearer fixture')
        self.assertEqual(calls[2].args[1]['Authorization'], 'Bearer fixture')
        self.assertEqual(calls[3].args[1], {})

    def test_bad_metadata_never_contacts_download_endpoint(self):
        original = self.artifact.copy()
        for field, value in [('name', 'wrong source'), ('digest', 'sha256:' + '0'*64),
                             ('size_in_bytes', 0), ('size_in_bytes', 3 * 1024**3)]:
            with self.subTest(field=field, value=value):
                self.artifact = dict(original, **{field: value})
                calls = self.run_caller(self.metadata(), error='mismatch|size')
                self.assertEqual(len(calls), 1)

    def test_wrong_run_stops_before_meta_or_archive_request(self):
        self.artifact['workflow_run']['id'] = 41
        calls = self.run_caller(self.metadata(), error='mismatch')
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0].args[0], self.base)

    def test_negative_mode_never_fetches_archive_even_for_this_run(self):
        self.env['METADATA_PROBE_ONLY'] = '1'
        calls = self.run_caller(self.metadata(), error='did not identify a different workflow run')
        self.assertEqual([x.args[0] for x in calls], [self.base])

    def test_only_verified_bytes_are_retained(self):
        output_path = self.directory / 'output'
        self.env.update(RETAIN_VERIFIED_ARCHIVE='1', GITHUB_OUTPUT=str(output_path))
        fixtures = lambda data: (self.metadata(), self.host_metadata(), self.redirect(self.blob), self.response(data))
        with patch.dict(os.environ, self.env, clear=True), patch.object(caller, 'request', side_effect=fixtures(b'x' * len(self.archive))):
            with self.assertRaisesRegex(ValueError, 'digest mismatch'):
                caller.main()
        self.assertEqual(list(self.directory.iterdir()), [])
        with patch.dict(os.environ, self.env, clear=True), patch.object(caller, 'request', side_effect=fixtures(self.archive)), contextlib.redirect_stdout(io.StringIO()):
            caller.main()
        retained = Path(output_path.read_text().strip().removeprefix('verified_archive='))
        self.assertEqual(retained.read_bytes(), self.archive)
        self.assertEqual(retained.parent.parent, self.directory)
        self.assertEqual(set(self.directory.iterdir()), {output_path, retained.parent})

    def test_unapproved_location_not_fetched(self):
        for target in ('https://unapproved.invalid/archive',
                       self.blob.replace('ssa16', 'ssa9999'), self.blob.replace('https:', 'http:'),
                       self.blob.replace('.net/', '.net:444/'), self.blob + '#fragment',
                       self.blob.replace('https://', 'https://fixture@')):
            with self.subTest(target=target):
                calls = self.run_caller(self.metadata(), self.host_metadata(), self.redirect(target), error='invalid download destination')
                self.assertEqual(len(calls), 3)

    def test_untrusted_or_missing_domain_listing_rejects_before_redirect(self):
        for hosts in [('*.blob.core.windows.net',), ('other.blob.core.windows.net',)]:
            calls = self.run_caller(self.metadata(), self.host_metadata(*hosts), error='no GitHub Actions storage')
            self.assertEqual(len(calls), 2)

    def test_wrong_bytes_are_not_accepted(self):
        for data, error in [(self.archive+b'+', 'exceeds'), (self.archive[:-1], 'size'),
                            (b'x'*len(self.archive), 'digest mismatch')]:
            with self.subTest(error=error):
                self.run_caller(self.metadata(), self.host_metadata(), self.redirect(self.blob), self.response(data), error=error)

    def test_redirect_handler_leaves_followup_to_explicit_validated_request(self):
        self.assertIsNone(caller.NoRedirect().redirect_request(None, None, 302, '', {}, self.blob))


if __name__ == '__main__':
    unittest.main()
