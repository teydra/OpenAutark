"""Secret-free source gate for the tagless Mac staging mode.

The product commit is a permanent pin written in the workflow file; it is checked
out separately from the workflow commit (which only has to be current main when
the run starts, and may differ from the product commit). Nothing here signs,
uploads or authenticates; it only decides whether the pinned commit is the one
the caller named and whether it is part of the workflow commit's history.

Usage (values come from the workflow environment, never from step output):
  mac-tagless-preflight.py mode      # prints mode=tagged|tagless
  mac-tagless-preflight.py resolve   # secret-free job: also requires current main
  mac-tagless-preflight.py recheck   # immediately before signing, after approval
"""
import json
import os
import re
import subprocess
import sys

SHA = re.compile(r'^[0-9a-f]{40}$')
TAG = re.compile(r'^v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$')
VERSION = re.compile(r'^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$')
ENTITLEMENTS = 'apps/desktop/assets/entitlements.mac.plist'


class Refused(ValueError):
    pass


def require(ok, message):
    if not ok:
        raise Refused(message)


# The build job holds no write token, so the unsigned package has to cross to the signing job through
# something other than the private draft. The only transports that need no extra permission or credential
# are an Actions artifact or cache, and both are readable by repository readers. Konrad approved that exposure as a
# one-time exception on 4 Dec 2026: only the unsigned ZIP of public source, one day, named UNSIGNED-CI-ONLY-NICHT-
# INSTALLIEREN-... (see mac-artifact-evidence.py). The workflow still ships MAC_TAGLESS_UNSIGNED_HANDOFF: blocked, so
# the mode refuses to start until the runner token's draft access has been checked and that value is changed on purpose.
UNSIGNED_HANDOFF_APPROVED = 'actions-artifact-unsigned'


def parse_mode(release_tag, product_sha, signed_test, extraction_test, negative_id, unsigned_handoff=''):
    """Exactly one of tag or product SHA. Tagless is a signed run, nothing else, and fails closed
    until the unsigned handoff between the build job and the signing job is approved."""
    tag, sha = (release_tag or '').strip(), (product_sha or '').strip()
    require(bool(tag) != bool(sha), 'give either release_tag or product_sha, not both or neither')
    if tag:
        return 'tagged'
    require(signed_test == 'true' and extraction_test == 'false' and not negative_id,
            'tagless mode is a signed run only (no extraction or negative test)')
    require(unsigned_handoff == UNSIGNED_HANDOFF_APPROVED,
            'tagless mode is disabled: no private way for the build job (no write token) to hand the unsigned '
            'package to the signing job is approved (MAC_TAGLESS_UNSIGNED_HANDOFF)')
    return 'tagless'


def git(*args, cwd=None):
    result = subprocess.run(['git', *args], cwd=cwd, check=False, capture_output=True, text=True)
    if result.returncode != 0:
        raise Refused('git ' + args[0] + ' failed')
    return result.stdout.strip()


def verify_source(product_sha, pin, version, workflow_sha, *, require_main_tip=None, cwd=None):
    """Return the exact product commit or raise Refused.

    require_main_tip: when given, a full SHA that workflow_sha must equal (the
    protected-main start gate). The recheck passes None: after a reviewer wait
    main may have moved, only the history of the approved workflow commit counts.
    """
    require(isinstance(pin, str) and SHA.fullmatch(pin), 'invalid pinned product SHA')
    require(isinstance(product_sha, str) and SHA.fullmatch(product_sha), 'product_sha must be a full lowercase SHA')
    require(product_sha == pin, 'product_sha is not the pinned product commit')
    require(isinstance(version, str) and VERSION.fullmatch(version), 'invalid pinned version')
    require(isinstance(workflow_sha, str) and SHA.fullmatch(workflow_sha), 'invalid workflow SHA')
    if require_main_tip is not None:
        require(require_main_tip == workflow_sha, 'workflow must be dispatched from current main')
    # rev-parse of a full SHA would accept any object name; demand a commit that echoes back.
    require(git('rev-parse', '--verify', '--end-of-options', product_sha + '^{commit}', cwd=cwd) == product_sha,
            'product commit not found')
    try:
        git('merge-base', '--is-ancestor', product_sha, workflow_sha, cwd=cwd)
    except Refused:
        raise Refused('product commit is not in the history of the workflow commit') from None
    package = json.loads(git('show', product_sha + ':apps/desktop/package.json', cwd=cwd))
    require(package.get('version') == version, 'product version differs from the pinned version')
    # mac-ci-sign.sh reads the entitlements from the workflow checkout.
    require(git('rev-parse', product_sha + ':' + ENTITLEMENTS, cwd=cwd)
            == git('rev-parse', workflow_sha + ':' + ENTITLEMENTS, cwd=cwd),
            'entitlements differ between product and workflow commit')
    return product_sha


def main(argv, env):
    command = argv[1] if len(argv) == 2 else ''
    if command == 'mode':
        print('mode=' + parse_mode(env.get('RELEASE_TAG', ''), env.get('PRODUCT_SHA', ''), env.get('SIGNED_TEST', ''),
                                   env.get('EXTRACTION_TEST', ''), env.get('NEGATIVE_ID', ''),
                                   env.get('UNSIGNED_HANDOFF', '')))
        return
    require(command in ('resolve', 'recheck'), 'unknown command')
    main_tip = None
    if command == 'resolve':
        git('fetch', '--no-tags', 'origin', '+refs/heads/main:refs/preflight/main')
        main_tip = git('rev-parse', '--verify', 'refs/preflight/main^{commit}')
    product = verify_source(env.get('PRODUCT_SHA', ''), env.get('PINNED_PRODUCT_SHA', ''),
                            env.get('PINNED_VERSION', ''), env.get('WORKFLOW_SHA', ''), require_main_tip=main_tip)
    print('tag_sha=' + product)  # name kept so downstream jobs read one source-commit output
    print('workflow_sha=' + env['WORKFLOW_SHA'])


if __name__ == '__main__':
    try:
        main(sys.argv, os.environ)
    except Refused as error:
        print('Tagless preflight refused: ' + str(error), file=sys.stderr)
        sys.exit(1)
