"""Offline tests for tagless Mac staging. Synthetic data only: no network, secrets or dispatch."""
import base64
import datetime
import hashlib
import importlib.util
import io
import json
import os
import pathlib
import plistlib
import re
import shutil
import subprocess
import tempfile
import unittest
import urllib.error
import zipfile
from unittest import mock
import mac_tagless_visibility as vis

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, HERE / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


pre = load('tagless_pre', 'mac-tagless-preflight.py')
hand = load('tagless_hand', 'mac-tagless-handoff.py')
outs = load('tagless_outs', 'mac-tagless-outputs.py')
evid = load('tagless_evid', 'mac-artifact-evidence.py')
caller = load('tagless_caller', 'mac-artifact-caller.py')

PRODUCT = '82eb4db5a9433fed885d0bd3b68792202129995d'
WORKFLOW = 'c' * 40
APPROVED = pre.UNSIGNED_HANDOFF_APPROVED


def git(cwd, *args):
    return subprocess.run(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', *args],
                          cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


class Repo:
    """A synthetic history: product commit, a later workflow commit, an unrelated side commit."""

    def __init__(self, directory, version='0.3.29', workflow_entitlements='same'):
        self.dir = directory
        git(directory, 'init', '-q')
        self.commit('product', version, 'same')
        self.product = git(directory, 'rev-parse', 'HEAD')
        self.commit('workflow', version, workflow_entitlements)
        self.workflow = git(directory, 'rev-parse', 'HEAD')
        git(directory, 'checkout', '-q', '-b', 'side', self.product)
        self.commit('side', version, 'side')
        self.side = git(directory, 'rev-parse', 'HEAD')

    def commit(self, message, version, entitlements):
        base = pathlib.Path(self.dir)
        (base / 'apps/desktop/assets').mkdir(parents=True, exist_ok=True)
        (base / 'apps/desktop/package.json').write_text(json.dumps({'version': version}))
        (base / 'apps/desktop/assets/entitlements.mac.plist').write_text(entitlements)
        (base / 'marker.txt').write_text(message)
        git(self.dir, 'add', '-A')
        git(self.dir, 'commit', '-q', '-m', message)


class ModeTest(unittest.TestCase):
    def test_exactly_one_of_tag_and_product(self):
        mode = pre.parse_mode
        self.assertEqual(mode('v0.3.29', '', 'true', 'false', ''), 'tagged')
        self.assertEqual(mode('v0.3.29', '', 'false', 'true', 'x'), 'tagged')
        self.assertEqual(mode('', PRODUCT, 'true', 'false', '', APPROVED), 'tagless')
        for args in (('', '', 'true', 'false', ''), ('v0.3.29', PRODUCT, 'true', 'false', ''),
                     ('', PRODUCT, 'false', 'false', ''), ('', PRODUCT, 'true', 'true', ''),
                     ('', PRODUCT, 'true', 'false', '123')):
            with self.assertRaises(pre.Refused):
                mode(*args, APPROVED) if len(args) == 5 else mode(*args)

    def test_tagless_is_closed_until_the_unsigned_handoff_is_approved(self):
        for value in ('', 'blocked', 'true', 'actions-artifact', 'Actions-Artifact-Unsigned'):
            with self.subTest(value=value), self.assertRaises(pre.Refused):
                pre.parse_mode('', PRODUCT, 'true', 'false', '', value)
        # The tagged route never looks at the switch.
        self.assertEqual(pre.parse_mode('v0.3.29', '', 'true', 'false', '', 'blocked'), 'tagged')
        env = {'RELEASE_TAG': '', 'PRODUCT_SHA': PRODUCT, 'SIGNED_TEST': 'true', 'EXTRACTION_TEST': 'false', 'NEGATIVE_ID': ''}
        with self.assertRaises(pre.Refused):
            pre.main(['x', 'mode'], dict(env, UNSIGNED_HANDOFF='blocked'))
        with self.assertRaises(pre.Refused):
            pre.main(['x', 'mode'], env)


class SourceTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.repo = Repo(temp.name)

    def verify(self, **override):
        r = self.repo
        args = dict(product_sha=r.product, pin=r.product, version='0.3.29', workflow_sha=r.workflow, cwd=r.dir)
        args.update(override)
        return pre.verify_source(args.pop('product_sha'), args.pop('pin'), args.pop('version'), args.pop('workflow_sha'), **args)

    def test_product_differs_from_workflow_commit(self):
        self.assertNotEqual(self.repo.product, self.repo.workflow)
        self.assertEqual(self.verify(), self.repo.product)
        self.assertEqual(self.verify(require_main_tip=self.repo.workflow), self.repo.product)
        # Equal commits are fine too: the rule is ancestry, not inequality.
        self.assertEqual(self.verify(product_sha=self.repo.workflow, pin=self.repo.workflow), self.repo.workflow)

    def test_refusals(self):
        r = self.repo
        cases = [dict(product_sha=r.product[:12]), dict(product_sha=r.product.upper()), dict(pin=r.workflow),
                 dict(product_sha=r.side, pin=r.side),
                 dict(version='0.3.30'), dict(require_main_tip=r.side), dict(product_sha='0' * 40, pin='0' * 40)]
        for case in cases:
            with self.subTest(case=case), self.assertRaises(pre.Refused):
                self.verify(**case)

    def test_entitlements_must_match_the_signing_checkout(self):
        with tempfile.TemporaryDirectory() as temp:
            other = Repo(temp, workflow_entitlements='changed')
            with self.assertRaises(pre.Refused):
                pre.verify_source(other.product, other.product, '0.3.29', other.workflow, cwd=temp)

    def test_wrong_version_in_product(self):
        with tempfile.TemporaryDirectory() as temp:
            other = Repo(temp, version='0.3.28')
            with self.assertRaises(pre.Refused):
                pre.verify_source(other.product, other.product, '0.3.29', other.workflow, cwd=temp)


def good_env():
    return {'GITHUB_REPOSITORY': 'teydra/OpenAutark', 'GITHUB_REPOSITORY_ID': '17', 'GITHUB_RUN_ID': '42',
            'GITHUB_RUN_ATTEMPT': '1', 'WORKFLOW_SHA': WORKFLOW, 'PINNED_PRODUCT_SHA': PRODUCT,
            'PINNED_VERSION': '0.3.29', 'STAGING_DRAFT_ID': '468868113', 'STAGING_DRAFT_TAG': 'v0.3.29-mac-k1',
            'STAGING_WRITERS': 'teydra'}


def good_release(cfg):
    return {'id': 468868113, 'draft': True, 'published_at': None, 'name': hand.TITLE.format(version='0.3.29'),
            'tag_name': 'v0.3.29-mac-k1', 'target_commitish': PRODUCT, 'assets': []}


def fake_app_zip(path, version='0.3.29', skip=(), extra=()):
    """A synthetic signed-and-stapled app bundle in the shape ditto writes."""
    members = {
        'Autark.app/': b'', 'Autark.app/Contents/': b'', 'Autark.app/Contents/MacOS/': b'',
        'Autark.app/Contents/_CodeSignature/': b'',
        'Autark.app/Contents/Info.plist': plistlib.dumps({'CFBundleShortVersionString': version}),
        'Autark.app/Contents/_CodeSignature/CodeResources': b'signature',
        'Autark.app/Contents/CodeResources': b'ticket',
        'Autark.app/Contents/MacOS/Autark': b'fictional executable',
    }
    for name in skip:
        del members[name]
    for name in extra:
        members[name] = b'x'
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        for name, data in members.items():
            z.writestr(name, data)


def fake_dmg(path, trailer=True):
    with open(path, 'wb') as out:
        out.write(os.urandom(4096))
        out.write((b'koly' if trailer else b'xxxx') + bytes(508))


def make_signing_output(directory, version='0.3.29', **zip_args):
    out = pathlib.Path(directory, 'sign-out')
    out.mkdir()
    fake_app_zip(out / outs.SIGN_ZIP, version, **zip_args)
    fake_dmg(out / outs.SIGN_DMG)
    return out


class FakeApi(hand.Api):
    """Records every call; knows no network."""

    def __init__(self, release, collaborators=None, tag=404, corrupt_readback=False):
        self.release = release
        self.collaborators = collaborators if collaborators is not None else [
            {'login': 'teydra', 'permissions': {'admin': True, 'push': True}}]
        self.tag = tag
        self.uploads, self.calls, self.stored = [], [], {}
        self.corrupt_readback = corrupt_readback

    def status(self, path, authenticated=True):
        self.calls.append((path, authenticated))
        if not authenticated:
            raise AssertionError('anonymous GET must not use the authenticated client')
        if '/git/ref/tags/' in path:
            return self.tag, None
        if '/collaborators' in path:
            return (200, self.collaborators) if self.collaborators != 'forbidden' else (403, None)
        return 200, self.release

    def json(self, path):
        return self.status(path)[1]

    def upload(self, release_id, name, path, content_type):
        self.uploads.append((name, content_type))
        data = pathlib.Path(path).read_bytes()
        asset_id = 100 + len(self.uploads)
        self.stored[asset_id] = data
        metadata = {'name': name, 'id': asset_id, 'state': 'uploaded', 'size': len(data),
                    'digest': 'sha256:' + hashlib.sha256(data).hexdigest(),
                    'browser_download_url': vis.browser_asset_url('untagged-deadbeef', name)}
        self.release['assets'].append(metadata.copy())
        return metadata

    def download(self, asset_id, expected_size, expected_sha256, destination=None):
        data = self.stored[asset_id]
        if self.corrupt_readback:
            data = data[:-1] + bytes([data[-1] ^ 1])
        hand.require(len(data) == expected_size and hashlib.sha256(data).hexdigest() == expected_sha256, 'read-back mismatch')


class HandoffTest(unittest.TestCase):
    def setUp(self):
        self.cfg = hand.config(good_env())
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.anon_error, self.anon_calls = None, []
        probe = mock.patch.object(vis, 'get_status', side_effect=self.setUpVisibility)
        probe.start()
        self.addCleanup(probe.stop)

    def setUpVisibility(self, url, accept):
        self.anon_calls.append((url, accept))
        if self.anon_error is not None and url.endswith('/releases/468868113'):
            return self.anon_error
        return (200 if url == vis.API + '/repos/' + vis.REPOSITORY else 404), {}

    def release_dir(self, **zip_args):
        sign = make_signing_output(self.tmp.name, **zip_args)
        target = pathlib.Path(self.tmp.name, 'release-out')
        outs.build(str(sign), str(target), hand.signed_prefix(self.cfg), '0.3.29',
                   now=datetime.datetime(2026, 12, 4, 8, 30, 15, 123456, tzinfo=datetime.timezone.utc))
        return target

    def test_config_is_strict(self):
        for key, value in (('GITHUB_REPOSITORY', 'other/repo'), ('GITHUB_RUN_ATTEMPT', '2'), ('STAGING_DRAFT_ID', '0x1'),
                           ('STAGING_DRAFT_TAG', 'v0.3.29'), ('WORKFLOW_SHA', 'abc'), ('STAGING_WRITERS', 'a b'),
                           ('PINNED_VERSION', '0.3)')):
            env = good_env()
            env[key] = value
            with self.subTest(key=key), self.assertRaises(hand.Refused):
                hand.config(env)
        env = good_env()
        del env['STAGING_DRAFT_ID']
        with self.assertRaises(hand.Refused):
            hand.config(env)

    def test_release_guard(self):
        hand.check_release(good_release(self.cfg), self.cfg)
        mutations = {'id': 1, 'draft': False, 'published_at': '2026-12-04T00:00:00Z', 'name': '0.3.29 Mac', 'tag_name': 'v0.3.29',
                     'target_commitish': 'main', 'assets': [{'name': 'notes.txt'}]}
        for key, value in mutations.items():
            release = good_release(self.cfg)
            release[key] = value
            with self.subTest(key=key), self.assertRaises(hand.Refused):
                hand.check_release(release, self.cfg)
        release = good_release(self.cfg)
        release['assets'] = [{'name': hand.signed_prefix(self.cfg) + 'latest-mac.yml'}]
        hand.check_release(release, self.cfg)
        # Unsigned package files never belong into the private draft any more.
        release['assets'] = [{'name': 'mac-staging-42-1-%s.zip' % PRODUCT}]
        with self.assertRaises(hand.Refused):
            hand.check_release(release, self.cfg)
        self.assertEqual(hand.TITLE.format(version='0.3.29'), '0.3.29 Mac – Staging – nicht veröffentlichen')

    def test_writers_must_equal_the_pinned_set(self):
        teydra = {'login': 'Teydra', 'permissions': {'push': True}}
        hand.check_writers([teydra, {'login': 'viewer', 'permissions': {'pull': True, 'push': False}}], self.cfg)
        for bad in ([], [teydra, {'login': 'dev', 'permissions': {'push': True}}], [teydra, {'login': 'dev', 'permissions': {'maintain': True}}],
                    [{'login': 'viewer', 'permissions': {'pull': True}}], [teydra, {'login': 'x'}],
                    [teydra] * 100, 'nope'):
            with self.subTest(bad=bad if isinstance(bad, str) else len(bad)), self.assertRaises(hand.Refused):
                hand.check_writers(bad, self.cfg)

    def test_guard_fails_closed(self):
        api = FakeApi(good_release(self.cfg))
        hand.guard(self.cfg, api)
        expected = vis.API + '/repos/' + vis.REPOSITORY
        self.assertEqual(self.anon_calls, [(expected + path, vis.ACCEPT_JSON)
                                          for path in ('', '/releases/468868113', '/releases/468868113/assets')])
        for kwargs in (dict(tag=200), dict(tag=403), dict(collaborators='forbidden'),
                       dict(collaborators=[{'login': 'teydra', 'permissions': {'push': True}}, {'login': 'o', 'permissions': {'push': True}}])):
            with self.subTest(kwargs=str(kwargs)[:40]), self.assertRaises(hand.Refused):
                hand.guard(self.cfg, FakeApi(good_release(self.cfg), **kwargs))

    def test_put_signed_stores_the_four_files_feed_last_and_refuses_a_replay(self):
        target = self.release_dir()
        release = good_release(self.cfg)
        api = FakeApi(release)
        stored = hand.put_signed(self.cfg, api, str(target))
        pre_ = hand.signed_prefix(self.cfg)
        self.assertEqual([n for n, _ in api.uploads],
                         [pre_ + 'autark-mac-universal.zip', pre_ + 'autark-mac-universal.dmg', pre_ + 'SHA256SUMS-mac.txt', pre_ + 'latest-mac.yml'])
        self.assertEqual(stored, [n for n, _ in api.uploads])
        self.assertEqual(len([c for c in api.calls if '/collaborators' in c[0]]), 2)  # guard before and after
        self.assertEqual(len(self.anon_calls), 18)  # twice 3 controls, then 3 routes x 4 assets
        for i, name in enumerate(stored):
            url = vis.API + '/repos/' + vis.REPOSITORY + '/releases/assets/' + str(101 + i)
            self.assertEqual(self.anon_calls[6 + 3*i:9 + 3*i], [
                (url, vis.ACCEPT_JSON), (url, 'application/octet-stream'),
                (vis.browser_asset_url('untagged-deadbeef', name), '*/*')])
        with self.assertRaises(hand.Refused):
            hand.put_signed(self.cfg, api, str(target))
        self.assertEqual(len(api.uploads), 4)

    def test_changed_authenticated_snapshot_refuses_handoff(self):
        target = self.release_dir()
        for key, value in (('id', 12345), ('digest', None), ('size', 1), ('state', 'starter'),
                           ('browser_download_url', 'https://example.invalid/a'),
                           ('browser_download_url', vis.browser_asset_url('untagged-aaa', hand.signed_prefix(self.cfg) + 'autark-mac-universal.zip'))):
            with self.subTest(key=key):
                api = FakeApi(good_release(self.cfg))
                original = api.json

                def changed(path):
                    result = original(path)
                    if api.uploads:
                        result['assets'][0][key] = value
                    return result

                api.json = changed
                with self.assertRaises(hand.Refused):
                    hand.put_signed(self.cfg, api, str(target))
                self.assertEqual(len(api.uploads), 4)

    def test_create_response_missing_digest_is_only_allowed_with_readback_and_snapshot(self):
        target = self.release_dir()
        for digest, passes in [(None, True), ('sha256:' + '0' * 64, False)]:
            api = FakeApi(good_release(self.cfg))
            upload = api.upload
            api.upload = lambda *args: dict(upload(*args), digest=digest)
            if passes:
                self.assertEqual(len(hand.put_signed(self.cfg, api, str(target))), 4)
            else:
                with self.assertRaises(hand.Refused):
                    hand.put_signed(self.cfg, api, str(target))
                self.assertEqual(len(api.uploads), 1)

    def test_one_visible_asset_stops_handoff_even_with_private_draft_and_list(self):
        target = self.release_dir()
        api = FakeApi(good_release(self.cfg))
        probe = vis.get_status
        with mock.patch.object(vis, 'get_status', side_effect=lambda url, accept:
                               (302, {'Location': 'https://example.invalid/never-follow'})
                               if accept == 'application/octet-stream' else probe(url, accept)):
            with self.assertRaisesRegex(vis.VisibilityRefused, '^MAC-ANON-ASSET-BYTES-UNEXPECTED-STATUS$'):
                hand.put_signed(self.cfg, api, str(target))
        self.assertEqual(len(api.uploads), 4)
        self.assertFalse(any(url.startswith(vis.WEB) for url, _ in self.anon_calls))

    def test_nothing_is_uploaded_when_the_guard_or_directory_fails(self):
        target = self.release_dir()
        api = FakeApi(good_release(self.cfg))
        for status, headers in ((200, {}), (403, {}), (403, {'X-RateLimit-Remaining': '0'}), (429, {})):
            self.anon_error = status, headers
            with self.subTest(status=status), self.assertRaises(vis.VisibilityRefused):
                hand.put_signed(self.cfg, api, str(target))
            self.assertEqual(api.uploads, [])
        self.anon_error = None
        for mutate in ('extra', 'missing', 'tamper-sums', 'tamper-feed', 'tamper-zip', 'symlink'):
            with self.subTest(mutate=mutate):
                directory = self.release_dir() if not target.exists() else target
                names = hand.outputs_module().names(hand.signed_prefix(self.cfg))
                copy = pathlib.Path(self.tmp.name, 'copy-' + mutate)
                shutil.copytree(directory, copy)
                if mutate == 'extra':
                    (copy / 'notes.txt').write_text('x')
                elif mutate == 'missing':
                    (copy / names['latest-mac.yml']).unlink()
                elif mutate == 'tamper-sums':
                    path = copy / names['SHA256SUMS-mac.txt']
                    path.write_text(path.read_text().replace('0', '1', 1) if '0' in path.read_text() else 'x')
                elif mutate == 'tamper-feed':
                    path = copy / names['latest-mac.yml']
                    path.write_text(path.read_text().replace('size: ', 'size: 9', 1))
                elif mutate == 'tamper-zip':
                    path = copy / names['autark-mac-universal.zip']
                    path.write_bytes(path.read_bytes() + b'x')
                elif mutate == 'symlink':
                    path = copy / names['SHA256SUMS-mac.txt']
                    path.unlink()
                    try:
                        os.symlink(copy / names['latest-mac.yml'], path)
                    except (OSError, NotImplementedError):
                        self.skipTest('symlinks not available')
                api = FakeApi(good_release(self.cfg))
                with self.assertRaises((hand.Refused, zipfile.BadZipFile)):
                    hand.put_signed(self.cfg, api, str(copy))
                self.assertEqual(api.uploads, [])

    def test_stored_bytes_are_read_back(self):
        target = self.release_dir()
        with self.assertRaises(hand.Refused):
            hand.put_signed(self.cfg, FakeApi(good_release(self.cfg), corrupt_readback=True), str(target))

    def test_a_foreign_asset_in_the_draft_stops_the_upload(self):
        target = self.release_dir()
        release = good_release(self.cfg)
        release['assets'] = [{'name': 'surprise.zip'}]
        api = FakeApi(release)
        with self.assertRaises(hand.Refused):
            hand.put_signed(self.cfg, api, str(target))
        self.assertEqual(api.uploads, [])

    def test_helper_can_only_post_new_assets(self):
        source = (HERE / 'mac-tagless-handoff.py').read_text()
        self.assertEqual(re.findall(r"method='([A-Z]+)'", source), ['POST'])
        for forbidden in ('DELETE', 'PATCH', "'PUT'", 'prerelease', 'make_latest', 'git/refs', '/git/tags'):
            self.assertNotIn(forbidden, source)
        self.assertEqual(hand.DOWNLOAD_HOSTS, {'objects.githubusercontent.com', 'release-assets.githubusercontent.com'})


class FakeResponse:
    def __init__(self, data, status=200):
        self.status, self._data = status, io.BytesIO(data)
        self.requested = []

    def read(self, n=-1):
        return self._data.read(n)

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class FakeOpener:
    """Answers the asset request with 200 and bytes or 302; every request is recorded with its headers."""

    def __init__(self, data, redirect=None, storage_status=200):
        self.data, self.redirect, self.storage_status = data, redirect, storage_status
        self.requests = []

    def open(self, request, timeout=None):
        self.requests.append((request.full_url, {k.lower(): v for k, v in request.header_items()}))
        if request.full_url.startswith('https://api.github.com/'):
            if self.redirect is None:
                return FakeResponse(self.data)
            headers = {'Location': self.redirect}
            raise urllib.error.HTTPError(request.full_url, 302, 'Found', headers, io.BytesIO(b''))
        return FakeResponse(self.data, self.storage_status)


class DownloadTest(unittest.TestCase):
    """Api.download: GitHub answers directly (200) or redirects (302) to allow-listed signed storage."""
    DATA = os.urandom(5000)
    SHA = hashlib.sha256(DATA).hexdigest()
    STORAGE = 'https://release-assets.githubusercontent.com/github-production-release-asset/1?X-Amz-Signature=abc'

    def api(self, **kwargs):
        api = hand.Api('t0ken')
        api.opener = FakeOpener(self.DATA, **kwargs)
        return api

    def test_direct_200(self):
        api = self.api()
        api.download(7, len(self.DATA), self.SHA)
        self.assertEqual(len(api.opener.requests), 1)
        self.assertIn('authorization', api.opener.requests[0][1])

    def test_redirect_302_sends_no_token_to_storage(self):
        api = self.api(redirect=self.STORAGE)
        with tempfile.TemporaryDirectory() as temp:
            target = os.path.join(temp, 'asset')
            api.download(7, len(self.DATA), self.SHA, target)
            self.assertEqual(pathlib.Path(target).read_bytes(), self.DATA)
        self.assertEqual(len(api.opener.requests), 2)
        self.assertIn('authorization', api.opener.requests[0][1])
        self.assertEqual(api.opener.requests[1][0], self.STORAGE)
        self.assertNotIn('authorization', api.opener.requests[1][1])

    def test_untrusted_redirects_are_refused_before_any_request_to_them(self):
        for location in ('http://release-assets.githubusercontent.com/x', 'https://evil.example/x',
                         'https://release-assets.githubusercontent.com.evil.example/x', 'https://user:pw@objects.githubusercontent.com/x',
                         'https://objects.githubusercontent.com:8443/x', 'https://objects.githubusercontent.com/x#frag', ''):
            with self.subTest(location=location):
                api = self.api(redirect=location)
                with self.assertRaises(hand.Refused):
                    api.download(7, len(self.DATA), self.SHA)
                self.assertEqual(len(api.opener.requests), 1)

    def test_wrong_hash_size_and_status_are_refused_in_both_modes(self):
        for redirect in (None, self.STORAGE):
            for label, size, sha in (('hash', len(self.DATA), '0' * 64), ('too small expected', len(self.DATA) - 1, self.SHA),
                                     ('too large expected', len(self.DATA) + 1, self.SHA)):
                with self.subTest(mode=redirect or 'direct', case=label):
                    api = self.api(redirect=redirect)
                    with tempfile.TemporaryDirectory() as temp:
                        target = os.path.join(temp, 'asset')
                        with self.assertRaises(hand.Refused):
                            api.download(7, size, sha, target)
                        self.assertFalse(os.path.exists(target))  # a wrong file never stays behind
        with self.assertRaises(hand.Refused):
            self.api(redirect=self.STORAGE, storage_status=206).download(7, len(self.DATA), self.SHA)

    def test_download_is_bounded(self):
        class Endless:
            status = 200

            def __init__(self):
                self.total = 0

            def read(self, n=-1):
                self.total += n
                return b'x' * n

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        endless = Endless()

        class Opener:
            def open(self, request, timeout=None):
                return endless
        api = hand.Api('t0ken')
        api.opener = Opener()
        with self.assertRaises(hand.Refused):
            api.download(7, 3000, hashlib.sha256(b'x' * 3000).hexdigest())
        self.assertLessEqual(endless.total, 3001)

    def test_invalid_requests(self):
        for args in ((0, 10, self.SHA), (7, 0, self.SHA), (7, 10, 'abc'), (7, hand.MAX_BYTES + 1, self.SHA), ('7', 10, self.SHA)):
            with self.subTest(args=args), self.assertRaises(hand.Refused):
                self.api().download(*args)


class OutputsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.pre = outs.prefix(42, 1, PRODUCT)
        self.now = datetime.datetime(2026, 12, 4, 8, 30, 15, 123456, tzinfo=datetime.timezone.utc)

    def build(self, **zip_args):
        sign = make_signing_output(self.tmp.name, **zip_args)
        target = pathlib.Path(self.tmp.name, 'release-out')
        return sign, target, outs.build(str(sign), str(target), self.pre, '0.3.29', now=self.now)

    def test_names_hashes_and_feed(self):
        sign, target, details = self.build()
        names = outs.names(self.pre)
        self.assertEqual(sorted(p.name for p in target.iterdir()), sorted(names.values()))
        zip_bytes = (sign / outs.SIGN_ZIP).read_bytes()
        dmg_bytes = (sign / outs.SIGN_DMG).read_bytes()
        self.assertEqual((target / names['autark-mac-universal.zip']).read_bytes(), zip_bytes)  # final bytes, untouched
        self.assertEqual((target / names['autark-mac-universal.dmg']).read_bytes(), dmg_bytes)
        sums = (target / names['SHA256SUMS-mac.txt']).read_text()
        self.assertEqual(sums, '%s  %s\n%s  %s\n' % (hashlib.sha256(zip_bytes).hexdigest(), names['autark-mac-universal.zip'],
                                                      hashlib.sha256(dmg_bytes).hexdigest(), names['autark-mac-universal.dmg']))
        sha512 = lambda data: base64.b64encode(hashlib.sha512(data).digest()).decode()
        expected = ('version: 0.3.29\nfiles:\n'
                    '  - url: %s\n    sha512: %s\n    size: %d\n'
                    '  - url: %s\n    sha512: %s\n    size: %d\n'
                    'path: %s\nsha512: %s\nreleaseDate: \'2026-12-04T08:30:15.123Z\'\n') % (
            names['autark-mac-universal.zip'], sha512(zip_bytes), len(zip_bytes),
            names['autark-mac-universal.dmg'], sha512(dmg_bytes), len(dmg_bytes),
            names['autark-mac-universal.zip'], sha512(zip_bytes))
        self.assertEqual((target / names['latest-mac.yml']).read_text(), expected)
        self.assertTrue(all(name.startswith('mac-signed-42-1-' + PRODUCT + '-') for name in names.values()))

    def test_second_run_names_never_collide(self):
        self.assertFalse(set(outs.names(outs.prefix(42, 1, PRODUCT)).values()) & set(outs.names(outs.prefix(43, 1, PRODUCT)).values()))

    def test_prefix_agrees_with_the_handoff_guard(self):
        cfg = hand.config(good_env())
        for name in outs.names(hand.signed_prefix(cfg)).values():
            self.assertTrue(hand.ASSET_NAME.fullmatch(name), name)

    def test_the_zip_must_be_one_signed_stapled_app_of_the_pinned_version(self):
        cases = {'unsigned': dict(skip=('Autark.app/Contents/_CodeSignature/CodeResources',)),
                 'not stapled': dict(skip=('Autark.app/Contents/CodeResources',)),
                 'no executable': dict(skip=('Autark.app/Contents/MacOS/Autark',)),
                 'other version': dict(version='0.3.28'),
                 'foreign top level': dict(extra=('__MACOSX/Autark.app/._x',)),
                 'traversal': dict(extra=('Autark.app/../evil',)),
                 'absolute': dict(extra=('/etc/passwd',))}
        for label, zip_args in cases.items():
            with self.subTest(case=label):
                shutil.rmtree(pathlib.Path(self.tmp.name), ignore_errors=True)
                os.makedirs(self.tmp.name, exist_ok=True)
                with self.assertRaises(outs.Refused):
                    self.build(**zip_args)

    def test_the_signing_output_must_be_exactly_the_two_files(self):
        sign = make_signing_output(self.tmp.name)
        (sign / 'extra.txt').write_text('x')
        with self.assertRaises(outs.Refused):
            outs.build(str(sign), str(pathlib.Path(self.tmp.name, 'o')), self.pre, '0.3.29')
        (sign / 'extra.txt').unlink()
        (sign / outs.SIGN_DMG).write_bytes(b'not a dmg' * 200)
        with self.assertRaises(outs.Refused):
            outs.build(str(sign), str(pathlib.Path(self.tmp.name, 'o2')), self.pre, '0.3.29')

    def test_an_existing_release_directory_is_never_reused(self):
        sign, target, _ = self.build()
        with self.assertRaises(FileExistsError):
            outs.build(str(sign), str(target), self.pre, '0.3.29')

    def test_invalid_context_is_refused(self):
        for args in ((0, 1, PRODUCT), (42, 0, PRODUCT), (42, 1, 'abc'), ('4x', 1, PRODUCT)):
            with self.subTest(args=args), self.assertRaises(outs.Refused):
                outs.prefix(*args)


class WorkflowTest(unittest.TestCase):
    text = (ROOT / '.github/workflows/mac-release-staging.yml').read_text()
    script = (ROOT / '.github/release-ci/mac-ci-sign.sh').read_text()

    def job(self, name, following):
        return self.text.split('\n  ' + name + ':\n', 1)[1].split('\n  ' + following + ':\n', 1)[0]

    def test_pins_and_the_closed_switch(self):
        self.assertIn('MAC_TAGLESS_PRODUCT_SHA: ' + PRODUCT, self.text)
        self.assertIn("MAC_STAGING_DRAFT_ID: '468868113'", self.text)
        self.assertIn('MAC_STAGING_DRAFT_TAG: v0.3.29-mac-k1', self.text)
        self.assertIn('MAC_STAGING_WRITERS: teydra', self.text)
        self.assertIn('MAC_TAGLESS_UNSIGNED_HANDOFF: blocked', self.text)  # shipped closed
        self.assertNotIn(APPROVED, self.text)
        self.assertNotIn('github.sha == ', self.text)  # the workflow commit is never required to equal the product commit

    def test_build_and_write_token_never_share_a_job(self):
        package = self.job('tagless-package', 'tagless-verify')
        self.assertIn('contents: read', package)
        for forbidden in ('contents: write', 'github.token', 'GH_TOKEN', 'secrets.', 'environment:', 'mac-tagless-handoff', 'actions: read'):
            self.assertNotIn(forbidden, package)
        self.assertLess(package.index('ref: ${{ github.sha }}'), package.index('mac_tagless_visibility.py'))
        self.assertLess(package.index('mac_tagless_visibility.py'), package.index('ref: ${{ needs.preflight.outputs.tag_sha }}'))
        self.assertLess(package.index('mac_tagless_visibility.py'), package.index('npm ci'))
        self.assertLess(package.index('npm ci'), package.index('upload-artifact'))
        self.assertIn('needs: [preflight, tagless-draft-guard]', package)
        self.assertNotIn('continue-on-error', package)
        # The write token exists only in jobs that run no npm and no product code.
        for name, following in (('tagless-draft-guard', 'tagless-package'), ('tagless-sign-test', 'verify')):
            job = self.job(name, following)
            self.assertIn('contents: write', job)
            for forbidden in ('npm ', 'node ', 'setup-node'):
                self.assertNotIn(forbidden, job)
        self.assertEqual(self.text.count('contents: write'), 2)

    def test_the_unsigned_artifact_is_the_only_one_and_short_lived(self):
        self.assertEqual(self.text.count('actions/upload-artifact'), 2)  # tagged package (unchanged) + tagless package
        tagless = self.text.split('\n  tagless-draft-guard:\n', 1)[1].split('\n  verify:\n', 1)[0]
        self.assertEqual(tagless.count('upload-artifact'), 1)
        self.assertIn('retention-days: 1', tagless)
        self.assertIn('overwrite: false', tagless)
        self.assertIn('if-no-files-found: error', tagless)
        self.assertNotIn('download-artifact', tagless)
        # One file only: no log, no directory, no wildcard, nothing signed.
        self.assertIn('path: ${{ runner.temp }}/autark-staging.zip', tagless)
        self.assertNotIn('path: |', tagless)
        for forbidden in ('*', '.log', 'mac-ci-sign', 'mac-signed'):
            self.assertNotIn(forbidden, tagless.split('uses: actions/upload-artifact', 1)[1].split('\n\n', 1)[0])
        # Only the package job uploads, and the tagless package job is the one that does it.
        self.assertEqual(self.job('tagless-package', 'tagless-verify').count('upload-artifact'), 1)

    def test_the_tagless_artifact_name_carries_the_warning(self):
        package = self.job('tagless-package', 'tagless-verify')
        self.assertIn("printf 'artifact_name=" + evid.TAGLESS_MARKER + "mac-staging-%s-%s-%s\\n'", package)
        # The tagged package job keeps the plain name.
        tagged = self.job('package', 'tagless-draft-guard')
        self.assertIn("printf 'artifact_name=mac-staging-%s-%s-%s\\n'", tagged)
        self.assertNotIn('UNSIGNED', tagged)
        self.assertRegex(evid.TAGLESS_MARKER, r'^UNSIGNED-CI-ONLY-NICHT-INSTALLIEREN-$')

    def test_tagless_artifact_mode_is_set_only_where_a_tagless_artifact_is_read(self):
        self.assertEqual(self.text.count('MAC_ARTIFACT_MODE: tagless'), 2)
        self.assertIn('MAC_ARTIFACT_MODE: tagless', self.job('tagless-verify', 'tagless-sign-test'))
        self.assertIn('MAC_ARTIFACT_MODE: tagless', self.job('tagless-sign-test', 'verify'))
        for legacy in (self.job('verify', 'extract-test'), self.job('extract-test', 'sign-test'), self.text.split('\n  sign-test:\n', 1)[1],
                       self.job('package', 'tagless-draft-guard')):
            self.assertNotIn('MAC_ARTIFACT_MODE', legacy)
        self.assertNotIn('MAC_ARTIFACT_MODE', self.text.split('\n  preflight:\n', 1)[0])  # never workflow-wide

    def test_no_rights_were_widened_and_the_gate_stays_closed(self):
        self.assertEqual(self.text.count('contents: write'), 2)
        self.assertNotIn('actions: write', self.text)
        self.assertNotIn('pull-requests', self.text)
        self.assertNotIn('workflow_run', self.text)
        self.assertEqual(self.text.count('actions: read'), 5)
        self.assertIn('MAC_TAGLESS_UNSIGNED_HANDOFF: blocked', self.text)

    def test_tagged_jobs_only_gain_a_mode_condition(self):
        self.assertIn("if: needs.preflight.outputs.mode == 'tagged' && github.repository", self.job('package', 'tagless-draft-guard'))
        self.assertIn("if: needs.preflight.outputs.mode == 'tagged'", self.job('verify', 'extract-test'))
        self.assertNotIn('tagless', self.job('extract-test', 'sign-test'))
        self.assertNotIn('tagless', self.text.split('\n  sign-test:\n', 1)[1])
        self.assertNotIn('MAC_TAGLESS_OUTPUTS', self.text.split('\n  sign-test:\n', 1)[1])

    def test_signing_scope(self):
        sign = self.job('tagless-sign-test', 'verify')
        self.assertIn('environment: mac-release', sign)
        self.assertEqual(self.text.count('environment: mac-release'), 2)
        before, after = sign.split('      - name: Sign and notarize', 1)
        signing, rest = after.split('      - name: Name the signed files', 1)
        self.assertNotIn('secrets.', before)
        self.assertNotIn('secrets.', rest)
        self.assertNotIn('GH_TOKEN', signing)  # secrets and the write token never meet in one step
        self.assertNotIn('github.token', signing)
        self.assertEqual(sign.count('mac-ci-sign.sh'), 1)
        self.assertIn("MAC_TAGLESS_OUTPUTS: '1'", signing)
        build, store = rest.split('      - name: Store the signed outputs', 1)
        self.assertNotIn('GH_TOKEN', build)
        self.assertEqual(store.count('mac-tagless-handoff.py put-signed'), 1)
        self.assertLess(before.index('mac_verified_extract.py'), before.index('mac-tagless-preflight.py recheck'))
        self.assertLess(before.index('mac-tagless-preflight.py recheck'), before.index('mac-tagless-handoff.py guard'))
        for needed in ('inputs.signed_test', '!inputs.extraction_test', "inputs.negative_wrong_run_artifact_id == ''",
                       "github.run_attempt == '1'", "github.ref == 'refs/heads/main'", 'needs.tagless-verify.outputs.artifact-digest'):
            self.assertIn(needed, sign)
        for job in (self.job('tagless-draft-guard', 'tagless-package'), self.job('tagless-package', 'tagless-verify'),
                    self.job('tagless-verify', 'tagless-sign-test')):
            self.assertNotIn('secrets.', job)
            self.assertNotIn('environment:', job)

    def test_sign_script_adds_only_gated_blocks(self):
        legacy = re.sub(r'# BEGIN tagless outputs.*?# END tagless outputs\n', '', self.script, flags=re.DOTALL)
        # What remains is the manual script, byte for byte the version that was in use before.
        self.assertEqual(hashlib.sha256(legacy.encode()).hexdigest(), LEGACY_SIGN_SHA256)
        for block in re.findall(r'# BEGIN tagless outputs.*?# END tagless outputs\n', self.script, flags=re.DOTALL):
            self.assertTrue('MAC_TAGLESS_OUTPUTS' in block or 'ZIPFILE' in block)
        self.assertIn('[ "${MAC_TAGLESS_OUTPUTS:-}" = 1 ]', self.script)
        for needed in ('ditto -c -k --norsrc --keepParent "$APP"', 'stapler validate "$ZAPP"', 'cdhash', 'lipo -archs', 'CFBundleShortVersionString'):
            self.assertIn(needed, self.script)

    def test_sign_script_parses(self):
        bash = shutil.which('bash')
        if not bash:
            self.skipTest('no bash')
        # The script goes in on stdin so a Windows path never reaches a WSL bash.
        result = subprocess.run([bash, '-n'], input=self.script.encode('utf-8'), capture_output=True)  # bytes: no CRLF
        if result.returncode != 0 and b'sh.exe' in result.stderr:
            self.skipTest('bash unusable here')
        self.assertEqual(result.returncode, 0, result.stderr.decode('utf-8', 'replace'))


class TaglessArtifactEvidenceTest(unittest.TestCase):
    """The tagless artifact is the warned, one-day name; the legacy check is not weakened."""
    DATA = b'fictional unsigned archive'

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = os.path.join(temp.name, 'artifact.zip')
        pathlib.Path(self.path).write_bytes(self.DATA)
        self.digest = 'sha256:' + hashlib.sha256(self.DATA).hexdigest()
        self.context = dict(repository='teydra/OpenAutark', repository_id=17, run_id=42, workflow_head_sha='a' * 40,
                            source_sha='b' * 40, upload_id=99, upload_digest=self.digest)
        self.artifact = dict(id=99, name=evid.TAGLESS_MARKER + 'mac-staging-42-1-' + 'b' * 40, expired=False,
                             digest=self.digest, size_in_bytes=len(self.DATA),
                             created_at='2026-12-04T10:00:00Z', expires_at='2026-12-05T10:00:00Z',
                             workflow_run=dict(id=42, repository_id=17, head_repository_id=17, head_branch='main', head_sha='a' * 40))

    def accepted(self, artifact, tagless):
        evid.verify_metadata(artifact, tagless=tagless, **self.context)
        evid.verify(artifact, archive_path=self.path, tagless=tagless, **self.context)

    def test_names(self):
        self.assertEqual(evid.expected_name(42, 'b' * 40), 'mac-staging-42-1-' + 'b' * 40)
        self.assertEqual(evid.expected_name(42, 'b' * 40, True), 'UNSIGNED-CI-ONLY-NICHT-INSTALLIEREN-mac-staging-42-1-' + 'b' * 40)
        for bad in ('tagless', 1, None, ''):
            with self.assertRaises(ValueError):
                evid.expected_name(42, 'b' * 40, bad)

    def test_tagless_accepts_exactly_the_warned_name(self):
        self.accepted(self.artifact, True)
        plain = dict(self.artifact, name='mac-staging-42-1-' + 'b' * 40)
        for name in (plain['name'], self.artifact['name'].lower(), 'UNSIGNED-' + plain['name'], self.artifact['name'] + 'x',
                     self.artifact['name'].replace('-1-', '-2-'), self.artifact['name'].replace('b' * 40, 'c' * 40)):
            with self.subTest(name=name[:30]), self.assertRaises(ValueError):
                self.accepted(dict(self.artifact, name=name), True)

    def test_legacy_is_unchanged_in_both_directions(self):
        plain = dict(self.artifact, name='mac-staging-42-1-' + 'b' * 40)
        plain.pop('created_at'); plain.pop('expires_at')  # tagged runs never needed these
        self.accepted(plain, False)
        evid.verify_metadata(plain, **self.context)  # default argument is the legacy mode
        evid.verify(plain, archive_path=self.path, **self.context)
        with self.assertRaises(ValueError):
            evid.verify_metadata(self.artifact, **self.context)  # the warned name is not a tagged artifact
        with self.assertRaises(ValueError):
            evid.verify(self.artifact, archive_path=self.path, **self.context)
        with self.assertRaises(ValueError):
            self.accepted(plain, True)  # a plain name is not accepted in tagless mode
        for bad in ('tagless', 1, None):
            with self.assertRaises(ValueError):
                evid.verify_metadata(plain, tagless=bad, **self.context)

    def test_every_other_check_still_applies_in_tagless_mode(self):
        for field, value in [('id', 100), ('expired', True), ('expired', None), ('digest', 'sha256:' + '0' * 64),
                             ('workflow_run', None), ('size_in_bytes', 0)]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.accepted(dict(self.artifact, **{field: value}), True)
        for field, value in [('id', 43), ('repository_id', 18), ('head_branch', 'other'), ('head_sha', 'b' * 40)]:
            run = dict(self.artifact['workflow_run'], **{field: value})
            with self.subTest(run=field), self.assertRaises(ValueError):
                self.accepted(dict(self.artifact, workflow_run=run), True)
        pathlib.Path(self.path).write_bytes(b'different')
        with self.assertRaises(ValueError):
            evid.verify(self.artifact, archive_path=self.path, tagless=True, **self.context)

    def test_one_day_retention_is_required_in_tagless_mode(self):
        for created, expires in (('2026-12-04T10:00:00Z', '2026-12-05T10:00:05Z'), ('2026-12-04T10:00:00+00:00', '2026-12-05T09:00:00+00:00')):
            self.accepted(dict(self.artifact, created_at=created, expires_at=expires), True)
        for created, expires in (('2026-12-04T10:00:00Z', '2026-12-11T10:00:00Z'),  # seven days
                                 ('2026-12-04T10:00:00Z', '2026-12-05T11:30:00Z'),
                                 ('2026-12-04T10:00:00Z', '2026-12-04T10:00:00Z'), ('2026-12-04T10:00:00Z', '2026-12-04T09:00:00Z'),
                                 ('2026-12-04T10:00:00', '2026-12-05T10:00:00'), ('x', 'y'), (None, None), (5, 6)):
            with self.subTest(created=created, expires=expires), self.assertRaises(ValueError):
                self.accepted(dict(self.artifact, created_at=created, expires_at=expires), True)
        for field in ('created_at', 'expires_at'):
            gone = dict(self.artifact)
            del gone[field]
            with self.assertRaises(ValueError):
                self.accepted(gone, True)


class TaglessCallerModeTest(unittest.TestCase):
    """mac-artifact-caller.py: MAC_ARTIFACT_MODE=tagless, nothing else, selects the tagless name and lifetime check."""
    ARCHIVE = b'fictional unsigned archive'
    BLOB = 'https://productionresultssa16.blob.core.windows.net/synthetic.zip?fixture=1'
    BASE = 'https://api.github.com/repos/teydra/OpenAutark/actions/artifacts/99'

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dir = pathlib.Path(temp.name)
        digest = hashlib.sha256(self.ARCHIVE).hexdigest()
        self.env = dict(GITHUB_REPOSITORY='teydra/OpenAutark', GITHUB_REPOSITORY_ID='17', GITHUB_RUN_ID='42', UPLOAD_ID='99',
                        UPLOAD_DIGEST=digest, GH_TOKEN='fixture', GITHUB_SHA='a' * 40, SOURCE_SHA='b' * 40, RUNNER_TEMP=temp.name,
                        MAC_ARTIFACT_MODE='tagless')
        self.artifact = dict(id=99, name=evid.TAGLESS_MARKER + 'mac-staging-42-1-' + 'b' * 40, expired=False, digest='sha256:' + digest,
                             size_in_bytes=len(self.ARCHIVE), created_at='2026-12-04T10:00:00Z', expires_at='2026-12-05T10:00:00Z',
                             workflow_run=dict(id=42, repository_id=17, head_repository_id=17, head_branch='main', head_sha='a' * 40))

    def replies(self, artifact):
        blob = io.BytesIO(self.ARCHIVE)
        blob.status = 200
        return [io.BytesIO(json.dumps(artifact).encode()),
                io.BytesIO(json.dumps({'domains': {'actions': ['productionresultssa16.blob.core.windows.net']}}).encode()),
                urllib.error.HTTPError(self.BASE + '/zip', 302, 'Found', {'Location': self.BLOB}, io.BytesIO()), blob]

    def run_caller(self, artifact, **env):
        from unittest.mock import patch
        with patch.dict(os.environ, dict(self.env, **env), clear=True), \
                patch.object(caller, 'request', side_effect=self.replies(artifact)) as request:
            caller.main()
        return request

    def test_tagless_mode_accepts_the_warned_artifact_and_names_no_token_in_output(self):
        self.assertEqual(self.run_caller(self.artifact).call_count, 4)
        self.assertEqual(list(self.dir.iterdir()), [])

    def test_the_warned_artifact_is_refused_without_the_mode_and_a_plain_one_with_it(self):
        env = dict(self.env)
        del env['MAC_ARTIFACT_MODE']
        from unittest.mock import patch
        for name, mode in ((self.artifact['name'], ''), ('mac-staging-42-1-' + 'b' * 40, 'tagless')):
            artifact = dict(self.artifact, name=name)
            with self.subTest(name=name[:12], mode=mode), patch.dict(os.environ, dict(env, MAC_ARTIFACT_MODE=mode), clear=True), \
                    patch.object(caller, 'request', side_effect=self.replies(artifact)) as request:
                with self.assertRaises(ValueError):
                    caller.main()
                self.assertEqual(request.call_count, 1)  # refused on authenticated metadata, no archive requested

    def test_unknown_modes_and_a_wrong_lifetime_are_refused_before_any_bytes(self):
        from unittest.mock import patch
        cases = [(self.artifact, dict(MAC_ARTIFACT_MODE='Tagless')), (self.artifact, dict(MAC_ARTIFACT_MODE='tagged')),
                 (dict(self.artifact, expires_at='2026-12-11T10:00:00Z'), {})]
        for artifact, env in cases:
            with self.subTest(env=env), patch.dict(os.environ, dict(self.env, **env), clear=True), \
                    patch.object(caller, 'request', side_effect=self.replies(artifact)) as request:
                with self.assertRaises(ValueError):
                    caller.main()
                self.assertLessEqual(request.call_count, 1)


# sha256 of .github/release-ci/mac-ci-sign.sh at origin/main 82eb4db5 (the manual script, before this change)
LEGACY_SIGN_SHA256 = '4e600bd3cafb70ffd12e3bbac04a4705ac43ecdf73adb3550a67f12ba4933807'

if __name__ == '__main__':
    unittest.main()
