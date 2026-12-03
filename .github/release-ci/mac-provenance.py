"""Pure policy for a future secret-free Mac release staging gate.

Inputs MUST come from authenticated GitHub API calls to the named repository and
from a complete, freshly fetched Git graph. This module does not authenticate data,
download artifacts, execute builds, or authorize signing.
"""
import re

REPOSITORY = 'teydra/OpenAutark'
WORKFLOW = '.github/workflows/build.yml'
SHA = re.compile(r'^[0-9a-f]{40}$')
TAG = re.compile(r'^v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$')


def verify(tag, commit, main_tip, is_ancestor, workflow, run):
    """Reject unless a protected-main push build succeeded for the exact tag commit.

    is_ancestor must be the result of git merge-base --is-ancestor commit main_tip
    against a complete graph fetched from the trusted origin. Never derive it from
    a supplied artifact or accept an input selected workflow path.
    """
    def require(condition, reason):
        if not condition:
            raise ValueError(reason)

    require(isinstance(tag, str) and TAG.fullmatch(tag), 'invalid release tag')
    require(isinstance(commit, str) and SHA.fullmatch(commit), 'invalid tag commit')
    require(isinstance(main_tip, str) and SHA.fullmatch(main_tip), 'invalid main tip')
    require(is_ancestor is True, 'tag commit is not proven on main')
    require(isinstance(workflow, dict) and workflow.get('path') == WORKFLOW
            and workflow.get('state') == 'active' and type(workflow.get('id')) is int
            and workflow['id'] > 0, 'untrusted workflow')
    require(isinstance(run, dict), 'missing run')
    require(run.get('repository', {}).get('full_name') == REPOSITORY
            and run.get('head_repository', {}).get('full_name') == REPOSITORY,
            'untrusted repository')
    require(type(run.get('workflow_id')) is int and run['workflow_id'] == workflow['id']
            and run.get('path') == WORKFLOW, 'wrong workflow')
    require(type(run.get('id')) is int and run['id'] > 0
            and run.get('event') == 'push' and run.get('head_branch') == 'main'
            and run.get('head_sha') == commit and run.get('status') == 'completed'
            and run.get('conclusion') == 'success', 'untrusted build run')
    return {'tag': tag, 'commit': commit, 'main_tip': main_tip, 'run_id': run['id']}
