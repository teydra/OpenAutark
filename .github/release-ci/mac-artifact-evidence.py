"""Offline consistency check, not authentication or release authorization.

The caller authenticates the GitHub API response and supplies trusted context and
upload step outputs independently. This module never selects a URL or extracts ZIPs.
"""
import datetime
import hashlib
import os
import re
import stat

SHA = re.compile(r'^[0-9a-f]{40}$')
DIGEST = re.compile(r'^sha256:[0-9a-f]{64}$')
REPOSITORY = 'teydra/OpenAutark'
MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024
# Tagless staging only (one-time exception): the unsigned package crosses as an Actions artifact that every reader
# of the repository can fetch, so its name says so and it lives one day. Tagged runs keep the plain name.
TAGLESS_MARKER = 'UNSIGNED-CI-ONLY-NICHT-INSTALLIEREN-'
TAGLESS_MAX_LIFETIME = datetime.timedelta(hours=25)


def expected_name(run_id, source_sha, tagless=False):
    if type(tagless) is not bool:
        raise ValueError('invalid artifact mode')
    return (TAGLESS_MARKER if tagless else '') + f'mac-staging-{run_id}-1-{source_sha}'


def one_day_lifetime(artifact):
    """Tagless only: created_at and expires_at exist and the artifact lives at most one day (plus slack)."""
    try:
        created = datetime.datetime.fromisoformat(artifact['created_at'].replace('Z', '+00:00'))
        expires = datetime.datetime.fromisoformat(artifact['expires_at'].replace('Z', '+00:00'))
        return (created.tzinfo is not None and expires.tzinfo is not None
                and datetime.timedelta(0) < expires - created <= TAGLESS_MAX_LIFETIME)
    except (KeyError, AttributeError, TypeError, ValueError):
        return False


def verify(artifact, *, repository, repository_id, run_id, workflow_head_sha,
           source_sha, upload_id, upload_digest, archive_path, tagless=False):
    """Verify one authenticated artifact API object against independent context.

    workflow_head_sha is this workflow run's main-branch head, NOT the checked-out
    source_sha. archive_path is chosen by the trusted caller, not from API data.
    """
    def require(ok, message):
        if not ok:
            raise ValueError(message)

    def positive_int(value):
        return type(value) is int and value > 0

    require(repository == REPOSITORY and positive_int(repository_id), 'invalid trusted repository')
    require(positive_int(run_id) and positive_int(upload_id), 'invalid trusted id')
    require(isinstance(workflow_head_sha, str) and SHA.fullmatch(workflow_head_sha)
            and isinstance(source_sha, str) and SHA.fullmatch(source_sha), 'invalid trusted SHA')
    require(isinstance(upload_digest, str) and DIGEST.fullmatch(upload_digest), 'invalid upload digest')
    require(isinstance(artifact, dict), 'missing artifact')
    run = artifact.get('workflow_run')
    require(isinstance(run, dict), 'missing artifact workflow run')
    require(type(artifact.get('id')) is int and artifact['id'] == upload_id, 'artifact id mismatch')
    require(artifact.get('name') == expected_name(run_id, source_sha, tagless), 'artifact name mismatch')
    require(not tagless or one_day_lifetime(artifact), 'artifact lifetime is not one day')
    require(artifact.get('expired') is False, 'artifact expired or expiration unknown')
    require(artifact.get('digest') == upload_digest, 'artifact digest mismatch')
    require(type(run.get('id')) is int and run['id'] == run_id
            and type(run.get('repository_id')) is int and run['repository_id'] == repository_id
            and type(run.get('head_repository_id')) is int and run['head_repository_id'] == repository_id
            and run.get('head_branch') == 'main' and run.get('head_sha') == workflow_head_sha,
            'artifact workflow context mismatch')
    try:
        with open(archive_path, 'rb') as archive:
            require(stat.S_ISREG(os.fstat(archive.fileno()).st_mode), 'archive is not a regular file')
            digest = hashlib.sha256()
            for block in iter(lambda: archive.read(1024 * 1024), b''):
                digest.update(block)
    except (OSError, TypeError, ValueError) as exc:
        raise ValueError('archive unavailable or unreadable') from exc
    require('sha256:' + digest.hexdigest() == upload_digest, 'archive digest mismatch')
    return {'artifact_id': upload_id, 'digest': upload_digest}


def verify_metadata(artifact, *, repository, repository_id, run_id, workflow_head_sha,
                    source_sha, upload_id, upload_digest, tagless=False):
    """Validate API evidence before any archive bytes are requested."""
    # Reuse the metadata portion of verify without touching a filesystem.
    def req(ok, message):
        if not ok: raise ValueError(message)
    req(repository == REPOSITORY and type(repository_id) is int and repository_id > 0, 'invalid trusted repository')
    req(type(run_id) is int and run_id > 0 and type(upload_id) is int and upload_id > 0, 'invalid trusted id')
    req(isinstance(workflow_head_sha, str) and SHA.fullmatch(workflow_head_sha) and isinstance(source_sha, str) and SHA.fullmatch(source_sha), 'invalid trusted SHA')
    req(isinstance(upload_digest, str) and DIGEST.fullmatch(upload_digest), 'invalid upload digest')
    req(isinstance(artifact, dict) and type(artifact.get('size_in_bytes')) is int and 0 < artifact['size_in_bytes'] <= MAX_ARCHIVE_BYTES, 'invalid artifact size')
    run = artifact.get('workflow_run')
    req(isinstance(run, dict) and type(artifact.get('id')) is int and artifact['id'] == upload_id, 'artifact id mismatch')
    req(artifact.get('name') == expected_name(run_id, source_sha, tagless) and artifact.get('expired') is False and artifact.get('digest') == upload_digest, 'artifact metadata mismatch')
    req(not tagless or one_day_lifetime(artifact), 'artifact lifetime is not one day')
    req(type(run.get('id')) is int and run['id'] == run_id and type(run.get('repository_id')) is int and run['repository_id'] == repository_id and type(run.get('head_repository_id')) is int and run['head_repository_id'] == repository_id and run.get('head_branch') == 'main' and run.get('head_sha') == workflow_head_sha, 'artifact workflow context mismatch')

def authenticated_size(artifact):
    return artifact['size_in_bytes']

def verify_archive(artifact, *, upload_digest, archive_path):
    try:
        with open(archive_path, 'rb') as archive:
            require = lambda ok, msg: (_ for _ in ()).throw(ValueError(msg)) if not ok else None
            require(stat.S_ISREG(os.fstat(archive.fileno()).st_mode), 'archive is not regular')
            data_digest = hashlib.sha256(); size = 0
            for block in iter(lambda: archive.read(1024 * 1024), b''):
                size += len(block); require(size <= authenticated_size(artifact) and size <= MAX_ARCHIVE_BYTES, 'archive too large'); data_digest.update(block)
    except OSError as exc: raise ValueError('archive unavailable') from exc
    require(size == authenticated_size(artifact) and 'sha256:' + data_digest.hexdigest() == upload_digest, 'archive size or digest mismatch')
