"""Anonymous, status-only GitHub GETs for tagless staging. No credentials, redirects or retries."""
import re
import sys
import urllib.error
import urllib.request
from urllib.parse import quote

REPOSITORY = 'teydra/OpenAutark'
API = 'https://api.github.com'
WEB = 'https://github.com'
DRAFT_ID = 468868113
ACCEPT_JSON = 'application/vnd.github+json'


class VisibilityRefused(ValueError):
    """The message is a fixed machine code, never a response or exception excerpt."""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def get_status(url, accept):
    headers = {'User-Agent': 'openautark-tagless-visibility', 'Accept': accept}
    if url.startswith(API + '/'):
        headers['X-GitHub-Api-Version'] = '2022-11-28'
    request = urllib.request.Request(url, headers=headers, method='GET')
    # No ambient proxy credentials, cookies, or authorization. Never read a response body.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    try:
        with opener.open(request, timeout=15) as response:
            return response.status, response.headers
    except urllib.error.HTTPError as error:
        with error:
            return error.code, error.headers


def require_status(step, url, expected, accept=ACCEPT_JSON):
    prefix = 'MAC-ANON-' + step
    try:
        code, headers = get_status(url, accept)
    except Exception:
        raise VisibilityRefused(prefix + '-TRANSPORT') from None
    limited = (code == 429 or headers.get('X-RateLimit-Remaining') == '0'
               or (code == 403 and bool(headers.get('Retry-After'))))
    if limited:
        raise VisibilityRefused(prefix + '-RATE-LIMIT')
    if code == 403:
        raise VisibilityRefused(prefix + '-FORBIDDEN-UNCONFIRMED')
    if code != expected:
        # A redirect, 200 or 206 is not evidence that a private asset is inaccessible.
        raise VisibilityRefused(prefix + '-UNEXPECTED-STATUS')
    print(prefix + '-OK', flush=True)


def draft_visibility(draft_id):
    if type(draft_id) is not int or draft_id != DRAFT_ID:
        raise VisibilityRefused('MAC-ANON-CONFIG')
    repo = API + '/repos/' + REPOSITORY
    draft = '%s/releases/%d' % (repo, draft_id)
    require_status('PUBLIC', repo, 200)
    require_status('DRAFT', draft, 404)
    require_status('ASSETS', draft + '/assets', 404)


def browser_asset_url(tag, name):
    return '%s/%s/releases/download/%s/%s' % (WEB, REPOSITORY, quote(tag, safe=''), quote(name, safe=''))


def valid_browser_asset_url(url, tag, name):
    if (not isinstance(url, str) or not re.fullmatch(r'[A-Za-z0-9_-][A-Za-z0-9._-]*', name)
            or not re.fullmatch(r'[A-Za-z0-9_-][A-Za-z0-9._-]*', tag)):
        return False
    if url == browser_asset_url(tag, name):
        return True
    # GitHub can assign an untagged draft alias. Never synthesize the probe URL.
    prefix = WEB + '/' + REPOSITORY + '/releases/download/'
    return re.fullmatch(re.escape(prefix) + r'untagged-[0-9a-f]{1,64}/' + re.escape(quote(name, safe='')), url) is not None


def asset_visibility(asset_id, tag, name, browser_url):
    if type(asset_id) is not int or asset_id <= 0 or not valid_browser_asset_url(browser_url, tag, name):
        raise VisibilityRefused('MAC-ANON-CONFIG')
    asset = '%s/repos/%s/releases/assets/%d' % (API, REPOSITORY, asset_id)
    require_status('ASSET-META', asset, 404)
    require_status('ASSET-BYTES', asset, 404, 'application/octet-stream')
    require_status('ASSET-WEB', browser_url, 404, '*/*')


if __name__ == '__main__':
    try:
        if len(sys.argv) != 2 or sys.argv[1] != str(DRAFT_ID):
            raise VisibilityRefused('MAC-ANON-CONFIG')
        draft_visibility(DRAFT_ID)
    except VisibilityRefused as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
