import json, os, re, sys, urllib.request, urllib.error, importlib.util, tempfile
from urllib.parse import urlsplit

# Called only from the trusted workflow checkout. Never print API URLs or tokens.
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

opener = urllib.request.build_opener(NoRedirect())
def request(url, headers):
    return opener.open(urllib.request.Request(url, headers=headers), timeout=60)

RESULT_STORAGE_HOST = re.compile(r'productionresultssa[0-9]+\.blob\.core\.windows\.net')

def artifact_storage_hosts(meta):
    domains = meta.get('domains') if isinstance(meta, dict) else None
    actions = domains.get('actions') if isinstance(domains, dict) else None
    if not isinstance(actions, list):
        raise ValueError('missing GitHub Actions storage domains')
    hosts = {host for host in actions if isinstance(host, str) and RESULT_STORAGE_HOST.fullmatch(host)}
    if not hosts:
        raise ValueError('no GitHub Actions storage domains')
    return hosts

def valid_blob_url(url, hosts):
    p = urlsplit(url)
    return (p.scheme == 'https' and p.hostname in hosts
            and p.port in (None, 443) and p.username is None and p.password is None
            and not p.fragment)

class WrongWorkflowRun(ValueError):
    pass

def main():
    e = os.environ
    repo = e['GITHUB_REPOSITORY']
    if repo != 'teydra/OpenAutark': raise ValueError('unexpected repository')
    sealed = e.get('MAC_INTERNAL_SEALED', 'false')
    if sealed not in ('true', 'false'):
        raise ValueError('invalid artifact schema')
    if sealed == 'true' and (
            e['GITHUB_RUN_ATTEMPT'] != '1' or e['GITHUB_REF'] != 'refs/heads/main'
            or e['GITHUB_WORKFLOW_REF'] != repo + '/.github/workflows/mac-release-staging.yml@refs/heads/main'
            or e['GITHUB_WORKFLOW_SHA'] != e['GITHUB_SHA']
            or e['SOURCE_SHA'] != '836f74bdf8bfebbe4560a0895661ffcd9ae08c95'):
        raise ValueError('invalid sealed workflow context')
    ids = [e[k] for k in ('GITHUB_REPOSITORY_ID', 'GITHUB_RUN_ID', 'UPLOAD_ID')]
    if not all(re.fullmatch(r'[1-9][0-9]*', x) for x in ids): raise ValueError('invalid id')
    repo_id, run_id, upload_id = map(int, ids)
    digest = e['UPLOAD_DIGEST']
    if not re.fullmatch(r'[0-9a-f]{64}', digest): raise ValueError('invalid upload digest')
    headers = {'Authorization': 'Bearer ' + e['GH_TOKEN'], 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28'}
    base = f'https://api.github.com/repos/{repo}/actions/artifacts/{upload_id}'
    with request(base, headers) as response:
        artifact = json.load(response)
    evidence_run = artifact.get('workflow_run') if isinstance(artifact, dict) else None
    if isinstance(evidence_run, dict) and type(evidence_run.get('id')) is int and evidence_run['id'] != run_id:
        raise WrongWorkflowRun('artifact workflow run mismatch')
    probe = e.get('METADATA_PROBE_ONLY', '')
    if probe not in ('', '1'):
        raise ValueError('invalid probe mode')
    if probe == '1':
        raise ValueError('negative probe did not identify a different workflow run')
    # Validate authenticated metadata and all independent context before requesting bytes.
    spec = importlib.util.spec_from_file_location('evidence', os.path.join(os.path.dirname(__file__), 'mac-artifact-evidence.py'))
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    module.verify_metadata(artifact, repository=repo, repository_id=repo_id, run_id=run_id,
                  workflow_head_sha=e['GITHUB_SHA'], source_sha=e['SOURCE_SHA'], upload_id=upload_id,
                  upload_digest='sha256:' + digest, sealed=sealed == 'true')
    # GitHub shuffles storage accounts. Trust only exact current hosts published by
    # GitHub's authenticated Meta API, never a shared Azure suffix or a naming pattern alone.
    with request('https://api.github.com/meta', headers) as response:
        hosts = artifact_storage_hosts(json.load(response))
    try:
        with request(base + '/zip', headers):
            raise ValueError('expected download redirect')
    except urllib.error.HTTPError as error:
        with error:
            if error.code != 302:
                raise ValueError('download redirect rejected') from None
            location = error.headers.get('Location', '')
    if not valid_blob_url(location, hosts):
        raise ValueError('invalid download destination')
    size = module.authenticated_size(artifact)
    retain = e.get('RETAIN_VERIFIED_ARCHIVE', '')
    if retain not in ('', '1'):
        raise ValueError('invalid retention request')
    with tempfile.TemporaryDirectory(prefix='mac-artifact-', dir=e['RUNNER_TEMP']) as directory:
        path = os.path.join(directory, 'archive.zip')
        with request(location, {}) as response, open(path, 'xb') as out:
            if response.status != 200:
                raise ValueError('unexpected archive response')
            total = 0
            while block := response.read(min(1024 * 1024, size - total + 1)):
                total += len(block)
                if total > size:
                    raise ValueError('archive exceeds authenticated size limit')
                out.write(block)
        module.verify_archive(artifact, upload_digest='sha256:' + digest, archive_path=path)
        if retain == '1':
            # Keep the private mkdtemp directory only after complete verification.
            # Copy exclusively into a second fresh private directory; errors clean it.
            import shutil
            destination = tempfile.mkdtemp(prefix='mac-verified-', dir=e['RUNNER_TEMP'])
            try:
                target = os.path.join(destination, 'archive.zip')
                with open(path, 'rb') as src, open(target, 'xb') as dst:
                    shutil.copyfileobj(src, dst)
                with open(e['GITHUB_OUTPUT'], 'a', encoding='utf-8') as output:
                    output.write('verified_archive=' + target + '\n')
            except BaseException:
                shutil.rmtree(destination)
                raise
    print('Artifact provenance and archive digest verified; archive not extracted.')

if __name__ == '__main__':
    try: main()
    except WrongWorkflowRun:
        print('Wrong workflow run rejected after authenticated metadata; archive not requested.', file=sys.stderr)
        sys.exit(1)
    except Exception:
        print('Artifact verification failed', file=sys.stderr)
        sys.exit(1)
