"""Offline tests of the profile checks. The signature tests need OpenSSL 3 ($OPENSSL_BIN or openssl on PATH).
Run: python3 apps/ios/Tools/test_testflight_profile_validation.py"""
import copy
import plistlib
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization

import testflight_fixtures as fx
from testflight_profile_validation import (APPLE_ROOT_FILE, APPLE_ROOT_SHA256, BUNDLES, GROUP, SIGNER_CN, SIGNER_ORG,
                                           signed_profile, validate_profile)

UUID = '00000000-0000-4000-8000-000000000001'


class Content(unittest.TestCase):
    def setUp(self):
        self.now = datetime.now(timezone.utc)
        self.p = {'Name': 'Autark Store (app)', 'ExpirationDate': self.now + timedelta(days=1), 'TeamIdentifier': ['TEAM123456'], 'DeveloperCertificates': [b'synthetic'], 'UUID': UUID, 'Entitlements': {'application-identifier': 'TEAM123456.' + BUNDLES[0], 'com.apple.developer.team-identifier': 'TEAM123456', 'com.apple.security.application-groups': [GROUP], 'get-task-allow': False, 'aps-environment': 'production'}}

    def check(self, p):
        return validate_profile(p, 'TEAM123456', BUNDLES[0], b'synthetic', self.now)

    def test_valid(self):
        self.assertEqual(self.check(self.p), UUID)

    def test_invalid(self):
        cases = [('ExpirationDate', self.now), ('TeamIdentifier', ['OTHER']), ('DeveloperCertificates', [b'other']), ('ProvisionedDevices', ['device']), ('ProvisionsAllDevices', True), ('Platform', ['OSX']), ('UUID', ''), ('UUID', '../../../tmp/x'), ('UUID', 'synthetic-uuid'), ('Name', ''), ('Name', 'two\nlines'), ('Name', 'x</string>'), ('Name', "quote' $(x)"), ('Name', 'trailing ')]
        for key, value in cases:
            p = copy.deepcopy(self.p); p[key] = value
            with self.subTest(key=key, value=value), self.assertRaises(ValueError): self.check(p)
        for key, value in [('application-identifier', 'wrong'), ('application-identifier', 'TEAM123456.*'), ('com.apple.developer.team-identifier', 'wrong'), ('com.apple.security.application-groups', []), ('get-task-allow', True)]:
            p = copy.deepcopy(self.p); p['Entitlements'][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError): self.check(p)

    def test_app_profile_must_allow_production_push(self):
        for value in (None, 'development'):
            p = copy.deepcopy(self.p); p['Entitlements']['aps-environment'] = value
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, 'does not allow Push'): self.check(p)

    def test_extensions(self):
        for bundle in BUNDLES[1:]:
            p = copy.deepcopy(self.p); p['Entitlements']['application-identifier'] = 'TEAM123456.' + bundle
            del p['Entitlements']['aps-environment']
            self.assertEqual(validate_profile(p, 'TEAM123456', bundle, b'synthetic', self.now), UUID)


class Anchor(unittest.TestCase):
    def test_committed_file_is_the_pinned_apple_root(self):
        certs = x509.load_pem_x509_certificates(APPLE_ROOT_FILE.read_bytes())
        self.assertEqual(len(certs), 1)
        self.assertEqual(certs[0].fingerprint(hashes.SHA256()).hex(), APPLE_ROOT_SHA256)
        self.assertEqual(APPLE_ROOT_SHA256, 'b0b1730ecbc7ff4505142c49f1295e6eda6bcaed7e2c68c5be91b5a11001f024')


@unittest.skipUnless(fx.openssl_available(), 'needs OpenSSL 3 (set OPENSSL_BIN)')
class Signature(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.chain = fx.Chain()
        cls.other = fx.Chain()

    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name, 'root.pem')
        self.root.write_bytes(self.chain.root_pem())
        self.content = plistlib.dumps({'Name': 'synthetic', 'marker': 'AAAAAAAA'})

    def verify(self, data, root=None, pin=None):
        return signed_profile(data, root or self.root, pinned_sha256=pin or self.chain.pin)

    def test_signed_content_comes_back(self):
        self.assertEqual(self.verify(self.chain.sign(self.content))['marker'], 'AAAAAAAA')

    def test_changed_content_is_refused(self):
        data = self.chain.sign(self.content)
        self.assertIn(b'AAAAAAAA', data)
        with self.assertRaisesRegex(ValueError, 'verification against the Apple Root CA failed'):
            self.verify(data.replace(b'AAAAAAAA', b'BBBBBBBB'))

    def test_unsigned_plist_is_refused(self):
        for data in (self.content, b'', b'junk' + self.content):
            with self.subTest(data=data[:4]), self.assertRaises(ValueError):
                self.verify(data)

    def test_other_root_is_refused(self):
        with self.assertRaisesRegex(ValueError, 'verification against'):
            self.verify(self.other.sign(self.content))

    def test_default_pin_refuses_a_chain_that_only_looks_like_apple(self):
        with self.assertRaisesRegex(ValueError, 'verification against'):
            signed_profile(self.chain.sign(self.content))
        with self.assertRaisesRegex(ValueError, 'not the pinned Apple Root CA'):
            signed_profile(self.chain.sign(self.content), self.root)

    def test_anchor_file_with_a_second_certificate_is_refused(self):
        self.root.write_bytes(self.chain.root_pem() + self.other.root_pem())
        with self.assertRaisesRegex(ValueError, 'not the pinned'):
            self.verify(self.chain.sign(self.content))

    def test_other_certificate_below_the_same_root_is_refused(self):
        for common_name, org in (('Apple Distribution: Someone', SIGNER_ORG), (SIGNER_CN, 'Someone Else')):
            leaf = self.chain.leaf(common_name, org)
            with self.subTest(cn=common_name), self.assertRaisesRegex(ValueError, 'provisioning profile signer'):
                self.verify(self.chain.sign(self.content, signer=leaf))

    def test_signer_with_the_right_name_but_another_issuer_is_refused(self):
        fake = fx.certificate(fx.name(SIGNER_CN, SIGNER_ORG), self.chain.signer_key, self.chain.root.subject, self.chain.root_key)
        with self.assertRaisesRegex(ValueError, 'provisioning profile signer'):
            self.verify(self.chain.sign(self.content, signer=fake))

    def test_self_signed_lookalike_is_refused(self):
        key = fx.rsa_key()
        lookalike = fx.certificate(fx.name(SIGNER_CN, SIGNER_ORG), key)
        with self.assertRaisesRegex(ValueError, 'verification against'):
            self.verify(self.chain.sign(self.content, signer=lookalike, key=key))

    def test_expired_signer_is_refused(self):
        old = self.chain.leaf(SIGNER_CN, SIGNER_ORG, start=-20, end=-2)
        with self.assertRaisesRegex(ValueError, 'verification against'):
            self.verify(self.chain.sign(self.content, signer=old))

    def test_signed_junk_is_refused(self):
        with self.assertRaisesRegex(ValueError, 'not a property list'):
            self.verify(self.chain.sign(b'not a plist'))

    def test_missing_openssl_fails_closed(self):
        with self.assertRaisesRegex(ValueError, 'OpenSSL could not be run'):
            signed_profile(self.chain.sign(self.content), self.root, openssl=str(Path(self.folder.name, 'none')),
                           pinned_sha256=self.chain.pin)


if __name__ == '__main__': unittest.main()
