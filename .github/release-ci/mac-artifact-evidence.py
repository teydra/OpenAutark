"""Offline consistency check, not authentication or release authorization.

The caller authenticates the GitHub API response and supplies trusted context and
upload step outputs independently. This module never selects a URL or extracts ZIPs.
"""
import hashlib
import os
import re
import stat

SHA = re.compile(r'^[0-9a-f]{40}$')
DIGEST = re.compile(r'^sha256:[0-9a-f]{64}$')
REPOSITORY = 'teydra/OpenAutark'


def verify(artifact, *, repository, repository_id, run_id, workflow_head_sha,
           source_sha, upload_id, upload_digest, archive_path):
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
    require(artifact.get('name') == f'mac-staging-{run_id}-1-{source_sha}', 'artifact name mismatch')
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
