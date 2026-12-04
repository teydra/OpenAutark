"""Private storage of the signed Mac outputs in one pinned, unpublished GitHub draft.

Only the signed outputs (update ZIP, DMG, checksum list, feed metadata) are stored here. Every command
first runs guard(): any doubt about the draft, its access or its tags fails closed. The only write
this helper ever makes is a POST to the pinned draft's assets endpoint under a run-bound name that does
not exist yet: no overwrite, no edit, no delete, no publish, no tag. After each upload the stored bytes
are read back and compared with the local file by size and SHA-256.

Commands (configuration only from the environment, see config()):
  guard                    read-only: draft, marker, anonymous 404, tags, writers
  put-signed RELEASE_DIR   validate the directory made by mac-tagless-outputs.py, guard, upload, read back
"""
import hashlib
import importlib.util
import json
import os
import re
import stat
import sys
from mac_tagless_visibility import VisibilityRefused, asset_visibility, draft_visibility, valid_browser_asset_url
import urllib.error
import urllib.request
from urllib.parse import quote, urlsplit

REPOSITORY = 'teydra/OpenAutark'
API = 'https://api.github.com'
UPLOADS = 'https://uploads.github.com'
SHA = re.compile(r'^[0-9a-f]{40}$')
HEX64 = re.compile(r'^[0-9a-f]{64}$')
POSITIVE = re.compile(r'^[1-9][0-9]*$')
VERSION = re.compile(r'^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$')
LOGIN = re.compile(r'^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$')
# Exactly the draft title the approved route created.
TITLE = '{version} Mac – Staging – nicht veröffentlichen'
# The draft may hold nothing but run-bound signed outputs.
ASSET_NAME = re.compile(r'^mac-signed-[1-9][0-9]*-[1-9][0-9]*-[0-9a-f]{40}-'
                        r'(?:autark-mac-universal\.zip|autark-mac-universal\.dmg|SHA256SUMS-mac\.txt|latest-mac\.yml)$')
# Release asset downloads redirect here; confirm the real host in the draft access test.
DOWNLOAD_HOSTS = frozenset({'objects.githubusercontent.com', 'release-assets.githubusercontent.com'})
MAX_BYTES = 2 * 1024 * 1024 * 1024
CONTENT_TYPES = {'.zip': 'application/zip', '.dmg': 'application/x-apple-diskimage', '.txt': 'text/plain',
                 '.yml': 'text/yaml'}


class Refused(ValueError):
    pass


def require(ok, message):
    if not ok:
        raise Refused(message)


def outputs_module():
    spec = importlib.util.spec_from_file_location('mac_tagless_outputs',
                                                  os.path.join(os.path.dirname(os.path.abspath(__file__)), 'mac-tagless-outputs.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def config(env):
    """Trusted context. Run ID, attempt, SHAs and the repository ID come from the workflow, never from assets."""
    keys = ('GITHUB_REPOSITORY', 'GITHUB_REPOSITORY_ID', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT', 'WORKFLOW_SHA',
            'PINNED_PRODUCT_SHA', 'PINNED_VERSION', 'STAGING_DRAFT_ID', 'STAGING_DRAFT_TAG', 'STAGING_WRITERS')
    require(all(env.get(k) for k in keys), 'handoff configuration is missing')
    require(env['GITHUB_REPOSITORY'] == REPOSITORY, 'unexpected repository')
    require(all(POSITIVE.fullmatch(env[k]) for k in ('GITHUB_REPOSITORY_ID', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT', 'STAGING_DRAFT_ID')),
            'invalid numeric configuration')
    require(env['GITHUB_RUN_ATTEMPT'] == '1', 'only a first attempt may store outputs')
    require(SHA.fullmatch(env['WORKFLOW_SHA']) and SHA.fullmatch(env['PINNED_PRODUCT_SHA']), 'invalid SHA configuration')
    require(VERSION.fullmatch(env['PINNED_VERSION']), 'invalid version')
    tag = env['STAGING_DRAFT_TAG']
    require(re.fullmatch(r'v[0-9.]+-[a-z0-9-]+', tag) and tag != 'v' + env['PINNED_VERSION'], 'invalid staging tag name')
    writers = frozenset(w.lower() for w in env['STAGING_WRITERS'].split(','))
    require(writers and all(LOGIN.fullmatch(w) for w in writers), 'invalid writers list')
    return {'repo': env['GITHUB_REPOSITORY'], 'repo_id': int(env['GITHUB_REPOSITORY_ID']),
            'run_id': int(env['GITHUB_RUN_ID']), 'attempt': int(env['GITHUB_RUN_ATTEMPT']),
            'workflow_sha': env['WORKFLOW_SHA'], 'product_sha': env['PINNED_PRODUCT_SHA'],
            'version': env['PINNED_VERSION'], 'draft_id': int(env['STAGING_DRAFT_ID']), 'draft_tag': tag,
            'writers': writers}


def signed_prefix(cfg):
    return outputs_module().prefix(cfg['run_id'], cfg['attempt'], cfg['product_sha'])


def check_release(release, cfg):
    """The one draft we trust: numeric ID, unpublished, exact marker, staging tag name, pinned target."""
    require(isinstance(release, dict), 'missing release')
    require(type(release.get('id')) is int and release['id'] == cfg['draft_id'], 'release ID is not the pinned draft')
    require(release.get('draft') is True and release.get('published_at') is None, 'release is not an unpublished draft')
    require(release.get('name') == TITLE.format(version=cfg['version']), 'draft marker mismatch')
    require(release.get('tag_name') == cfg['draft_tag'], 'unexpected draft tag name')
    require(release.get('target_commitish') == cfg['product_sha'], 'draft target is not the pinned product commit')
    assets = release.get('assets')
    require(isinstance(assets, list), 'missing asset list')
    for asset in assets:
        require(isinstance(asset, dict) and isinstance(asset.get('name'), str) and ASSET_NAME.fullmatch(asset['name']),
                'unexpected asset in the staging draft')


def check_writers(collaborators, cfg):
    """Everyone with push or higher must be exactly the pinned writers; one complete page only."""
    require(isinstance(collaborators, list) and 0 < len(collaborators) < 100, 'collaborator list unusable')
    found = set()
    for user in collaborators:
        permissions = user.get('permissions') if isinstance(user, dict) else None
        login = user.get('login') if isinstance(user, dict) else None
        require(isinstance(permissions, dict) and isinstance(login, str), 'collaborator permissions unreadable')
        if any(permissions.get(level) is True for level in ('push', 'maintain', 'admin')):
            found.add(login.lower())
    require(found == cfg['writers'], 'draft write access differs from the pinned writers')


class Api:
    """Authenticated and anonymous GitHub calls; redirects are never followed implicitly."""

    class _NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None

    def __init__(self, token):
        require(bool(token), 'missing token')
        self.token = token
        self.opener = urllib.request.build_opener(self._NoRedirect())

    def headers(self, authenticated=True, accept='application/vnd.github+json'):
        headers = {'Accept': accept, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'mac-tagless-handoff'}
        if authenticated:
            headers['Authorization'] = 'Bearer ' + self.token
        return headers

    def status(self, path, authenticated=True):
        request = urllib.request.Request(API + path, headers=self.headers(authenticated))
        try:
            with self.opener.open(request, timeout=60) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as error:
            with error:
                return error.code, None

    def json(self, path):
        code, body = self.status(path)
        require(code == 200 and body is not None, 'GitHub API request refused')
        return body

    def upload(self, release_id, name, path, content_type):
        """The only write: POST of one new asset. GitHub refuses a name that already exists (no overwrite)."""
        size = os.path.getsize(path)
        headers = self.headers()
        headers.update({'Content-Type': content_type, 'Content-Length': str(size)})
        url = '%s/repos/%s/releases/%d/assets?name=%s' % (UPLOADS, REPOSITORY, release_id, quote(name, safe=''))
        with open(path, 'rb') as data:
            request = urllib.request.Request(url, data=data, headers=headers, method='POST')
            with self.opener.open(request, timeout=900) as response:
                require(response.status == 201, 'asset upload refused')
                return json.load(response)

    def _read(self, response, expected_size, expected_sha256, destination):
        require(response.status == 200, 'unexpected download response')
        digest, total = hashlib.sha256(), 0
        out = open(destination, 'xb') if destination else None
        try:
            # Read at most one byte beyond the expected size: anything longer is refused at once.
            while block := response.read(min(1024 * 1024, expected_size - total + 1)):
                total += len(block)
                require(total <= expected_size, 'download exceeds the expected size')
                digest.update(block)
                if out:
                    out.write(block)
            require(total == expected_size, 'download is shorter than the expected size')
            require(digest.hexdigest() == expected_sha256, 'download digest mismatch')
        except BaseException:
            if out:
                out.close()
                out = None
                os.remove(destination)
            raise
        finally:
            if out:
                out.close()

    def download(self, asset_id, expected_size, expected_sha256, destination=None):
        """Read a release asset and require the exact size and SHA-256 (destination None: check only).

        GitHub answers the authenticated API request either with the bytes (200) or with a redirect (302)
        to signed storage. The redirect target must be an allow-listed HTTPS host; it is requested bare,
        so the token never leaves api.github.com. A partial or wrong file is removed.
        """
        require(type(asset_id) is int and asset_id > 0 and type(expected_size) is int and 0 < expected_size <= MAX_BYTES
                and HEX64.fullmatch(expected_sha256 or ''), 'invalid download request')
        request = urllib.request.Request('%s/repos/%s/releases/assets/%d' % (API, REPOSITORY, asset_id),
                                         headers=self.headers(accept='application/octet-stream'))
        try:
            with self.opener.open(request, timeout=60) as response:
                self._read(response, expected_size, expected_sha256, destination)
                return
        except urllib.error.HTTPError as error:
            with error:
                require(error.code == 302, 'asset download refused')
                location = error.headers.get('Location', '')
        parts = urlsplit(location)
        require(parts.scheme == 'https' and parts.hostname in DOWNLOAD_HOSTS and parts.port in (None, 443)
                and parts.username is None and parts.password is None and not parts.fragment,
                'asset download destination not trusted')
        # No credentials leave GitHub's API: the signed storage URL is requested bare.
        with self.opener.open(urllib.request.Request(location, headers={'User-Agent': 'mac-tagless-handoff'}), timeout=300) as response:
            self._read(response, expected_size, expected_sha256, destination)


def guard(cfg, api):
    """Read-only. Re-run before every upload; returns the release."""
    base = '/repos/%s' % cfg['repo']
    release = api.json('%s/releases/%d' % (base, cfg['draft_id']))
    check_release(release, cfg)
    # A working anonymous public control is required before either private 404 counts.
    draft_visibility(cfg['draft_id'])
    # Neither the staging tag nor the real release tag may exist as a Git ref.
    for tag in (cfg['draft_tag'], 'v' + cfg['version']):
        require(api.status('%s/git/ref/tags/%s' % (base, quote(tag, safe='')))[0] == 404, 'a release tag ref exists')
    code, collaborators = api.status('%s/collaborators?affiliation=all&per_page=100' % base)
    require(code == 200, 'collaborators are not readable with this token')
    check_writers(collaborators, cfg)
    return release


def check_signed_dir(cfg, release_dir):
    """The directory is exactly what mac-tagless-outputs.py writes for this run, and internally consistent.

    Returns [(asset name, path, size, sha256)] in upload order: feed metadata last, so a feed never exists
    before the files it points to.
    """
    out = outputs_module()
    pre = signed_prefix(cfg)
    target = out.names(pre)
    require(sorted(os.listdir(release_dir)) == sorted(target.values()), 'unexpected files in the release directory')
    entries = {}
    for kind, name in target.items():
        path = os.path.join(release_dir, name)
        require(stat.S_ISREG(os.lstat(path).st_mode), 'release file is not a regular file')
        entries[kind] = (name, path) + out.hash_file(path)  # name, path, size, sha256, sha512
    zip_e, dmg_e = entries[out.KINDS[0]], entries[out.KINDS[1]]
    out.check_zip(zip_e[1], cfg['version'])
    out.check_dmg(dmg_e[1])
    with open(entries['SHA256SUMS-mac.txt'][1], 'rb') as data:
        sums = data.read().decode('utf-8')
    require(sums == out.render_sums([(zip_e[0], zip_e[3]), (dmg_e[0], dmg_e[3])]), 'checksum list does not match the files')
    with open(entries['latest-mac.yml'][1], 'rb') as data:
        feed = data.read().decode('utf-8')
    date = out.RELEASE_DATE.search(feed)
    require(date is not None, 'feed has no release date')
    require(feed == out.render_feed(cfg['version'], [(zip_e[0], zip_e[4], zip_e[2]), (dmg_e[0], dmg_e[4], dmg_e[2])], date.group(1)),
            'feed does not match the files')
    return [(e[0], e[1], e[2], e[3]) for e in (zip_e, dmg_e, entries['SHA256SUMS-mac.txt'], entries['latest-mac.yml'])]


def put_signed(cfg, api, release_dir):
    files = check_signed_dir(cfg, release_dir)
    release = guard(cfg, api)
    existing = {asset['name'] for asset in release['assets']}
    require(not existing & {f[0] for f in files}, 'this run already stored its outputs')
    uploaded = {}
    for name, path, size, sha256 in files:
        content_type = CONTENT_TYPES[os.path.splitext(name)[1]]
        created = api.upload(cfg['draft_id'], name, path, content_type)
        asset_id = created.get('id') if isinstance(created, dict) else None
        require(type(asset_id) is int and asset_id > 0 and asset_id not in {asset[0] for asset in uploaded.values()},
                'uploaded asset ID is not usable')
        browser_url = confirm_asset(cfg, created, name, size, sha256, asset_id, require_digest=False)
        api.download(asset_id, size, sha256)  # byte-for-byte, authenticated, no fallback on failure
        uploaded[name] = (asset_id, browser_url)

    # Fresh authenticated release snapshot plus independent anonymous checks of the actual files.
    # A failed check leaves the draft unpublished; it never produces the handoff success marker.
    after = guard(cfg, api)
    for name, _, size, sha256 in files:
        asset_id, browser_url = uploaded[name]
        candidates = [asset for asset in after['assets'] if asset['name'] == name or asset.get('id') == asset_id]
        require(len(candidates) == 1, 'stored asset ID or name is missing or ambiguous')
        require(confirm_asset(cfg, candidates[0], name, size, sha256, asset_id) == browser_url,
                'stored browser route changed after upload')
        asset_visibility(asset_id, cfg['draft_tag'], name, browser_url)
    return [f[0] for f in files]


def confirm_asset(cfg, asset, name, size, sha256, asset_id, *, require_digest=True):
    digest = asset.get('digest')
    browser_url = asset.get('browser_download_url')
    require(asset.get('name') == name and asset.get('state') == 'uploaded'
            and type(asset.get('size')) is int and asset['size'] == size
            and type(asset.get('id')) is int and asset['id'] == asset_id
            and (digest == 'sha256:' + sha256 or (digest is None and not require_digest))
            and valid_browser_asset_url(browser_url, cfg['draft_tag'], name),
            'stored asset metadata is not the expected ID, URL, size and digest')
    return browser_url


def main(argv, env):
    command = argv[1] if len(argv) > 1 else ''
    cfg = config(env)
    api = Api(env.get('GH_TOKEN', ''))
    if command == 'guard' and len(argv) == 2:
        guard(cfg, api)
    elif command == 'put-signed' and len(argv) == 3:
        put_signed(cfg, api, argv[2])
        print('MAC-HANDOFF-ASSETS-CONFIRMED')
    else:
        raise Refused('unknown command')
    print('MAC-HANDOFF-GUARD-OK' if command == 'guard' else 'MAC-HANDOFF-OK')


if __name__ == '__main__':
    try:
        main(sys.argv, os.environ)
    except VisibilityRefused as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
    except Refused:
        print('MAC-HANDOFF-REFUSED', file=sys.stderr)
        sys.exit(1)
    except Exception:
        print('MAC-HANDOFF-FAILED', file=sys.stderr)
        sys.exit(1)
