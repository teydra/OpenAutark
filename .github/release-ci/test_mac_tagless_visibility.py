"""Isolated tests; every HTTP response is synthetic."""
import contextlib
import email.message
import io
import unittest
from unittest import mock
import urllib.error

import mac_tagless_visibility as vis


class VisibilityTest(unittest.TestCase):
    def assert_probe(self, outcomes, code, count, oks=()):
        with mock.patch.object(vis, 'get_status', side_effect=outcomes) as request:
            with contextlib.redirect_stdout(io.StringIO()) as out:
                if code is None:
                    vis.draft_visibility(vis.DRAFT_ID)
                else:
                    with self.assertRaises(vis.VisibilityRefused) as exc:
                        vis.draft_visibility(vis.DRAFT_ID)
                    self.assertEqual(str(exc.exception), code)
            self.assertEqual(request.call_count, count)
            self.assertEqual(out.getvalue().splitlines(), list(oks))
            return request.call_args_list

    def test_strict_order_and_status(self):
        calls = self.assert_probe([(200, {}), (404, {}), (404, {})], None, 3,
                                  ('MAC-ANON-PUBLIC-OK', 'MAC-ANON-DRAFT-OK', 'MAC-ANON-ASSETS-OK'))
        root = vis.API + '/repos/' + vis.REPOSITORY
        self.assertEqual(calls, [mock.call(root + path, vis.ACCEPT_JSON)
                                 for path in ('', '/releases/468868113', '/releases/468868113/assets')])

    def test_404_without_public_200_is_not_evidence(self):
        self.assert_probe([(404, {})], 'MAC-ANON-PUBLIC-UNEXPECTED-STATUS', 1)

    def test_rate_limit_stops_without_another_request(self):
        for status, headers in ((403, {'X-RateLimit-Remaining': '0'}), (403, {'Retry-After': '60'}),
                                (429, {}), (200, {'X-RateLimit-Remaining': '0'})):
            with self.subTest(status=status):
                self.assert_probe([(status, headers)], 'MAC-ANON-PUBLIC-RATE-LIMIT', 1)

    def test_later_forbidden_does_not_count_as_private(self):
        self.assert_probe([(200, {}), (403, {})], 'MAC-ANON-DRAFT-FORBIDDEN-UNCONFIRMED', 2,
                          ('MAC-ANON-PUBLIC-OK',))

    def test_other_status_on_asset_list_fails(self):
        for status in (200, 302, 401, 451, 500):
            with self.subTest(status=status):
                self.assert_probe([(200, {}), (404, {}), (status, {})],
                                  'MAC-ANON-ASSETS-UNEXPECTED-STATUS', 3,
                                  ('MAC-ANON-PUBLIC-OK', 'MAC-ANON-DRAFT-OK'))

    def test_transport_refused_without_raw_exception(self):
        self.assert_probe([OSError('private-filename-never-print')], 'MAC-ANON-PUBLIC-TRANSPORT', 1)

    def test_wrong_draft_id_makes_no_request(self):
        with mock.patch.object(vis, 'get_status') as request:
            with self.assertRaisesRegex(vis.VisibilityRefused, '^MAC-ANON-CONFIG$'):
                vis.draft_visibility(1)
            request.assert_not_called()

    def test_asset_metadata_and_binary_and_web_are_required(self):
        for position, step in enumerate(('ASSET-META', 'ASSET-BYTES', 'ASSET-WEB')):
            for status, failure in ((200, 'UNEXPECTED-STATUS'), (206, 'UNEXPECTED-STATUS'),
                                    (302, 'UNEXPECTED-STATUS'), (403, 'FORBIDDEN-UNCONFIRMED'),
                                    (429, 'RATE-LIMIT')):
                with self.subTest(step=step, status=status):
                    with mock.patch.object(vis, 'get_status',
                                           side_effect=[(404, {})] * position + [(status, {})]) as request:
                        with contextlib.redirect_stdout(io.StringIO()):
                            with self.assertRaisesRegex(vis.VisibilityRefused, '^MAC-ANON-%s-%s$' % (step, failure)):
                                vis.asset_visibility(91, 'v0.3.29-mac-k1', 'test.zip', vis.browser_asset_url('untagged-deadbeef', 'test.zip'))
                        self.assertEqual(request.call_count, position + 1)

    def test_wire_shape_no_auth_no_body_no_redirect_no_retry(self):
        root = vis.API + '/repos/' + vis.REPOSITORY
        headers = email.message.Message()
        headers['Location'] = 'https://example.invalid/ignore'
        headers['X-RateLimit-Remaining'] = '20'
        body = mock.MagicMock()
        body.closed = False
        error = urllib.error.HTTPError(root, 302, 'private-message', headers, body)
        with mock.patch.object(vis.urllib.request, 'build_opener') as build:
            build.return_value.open.side_effect = error
            self.assertEqual(vis.get_status(root, vis.ACCEPT_JSON)[0], 302)
            proxy, redirect = build.call_args.args
            self.assertEqual(proxy.proxies, {})
            self.assertIsNone(redirect.redirect_request(None, None, 302, '', headers, headers['Location']))
            request, = build.return_value.open.call_args.args
            self.assertEqual(request.get_method(), 'GET')
            self.assertEqual(request.full_url, root)
            self.assertEqual({name.lower() for name, _ in request.header_items()},
                             {'user-agent', 'accept', 'x-github-api-version'})
            build.return_value.open.assert_called_once()
            body.read.assert_not_called()


class BrowserRouteTests(unittest.TestCase):
    def test_only_exact_restricted_browser_route_is_accepted(self):
        tag, name = 'v0.3.29-mac-k1', 'test.zip'
        alias = vis.browser_asset_url('untagged-deadbeef', name)
        self.assertTrue(vis.valid_browser_asset_url(alias, tag, name))
        self.assertTrue(vis.valid_browser_asset_url(vis.browser_asset_url(tag, name), tag, name))
        for bad in (alias + '?x=y', alias + '#fragment', alias.replace('github.com', 'other.invalid'),
                    alias.replace('github.com', 'github.com@other.invalid'), alias.replace('test.zip', 'other.zip'),
                    alias.replace('deadbeef', '%64eadbeef'), alias.replace('/teydra/', '/other/'),
                    alias.replace('deadbeef', 'wrong'), None):
            with self.subTest(bad=bad), mock.patch.object(vis, 'get_status') as request:
                with self.assertRaisesRegex(vis.VisibilityRefused, '^MAC-ANON-CONFIG$'):
                    vis.asset_visibility(91, tag, name, bad)
                request.assert_not_called()


if __name__ == '__main__':
    unittest.main()
