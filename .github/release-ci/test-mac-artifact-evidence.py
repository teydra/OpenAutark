import copy
import hashlib
import importlib.util
import os
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('evidence', os.path.join(os.path.dirname(__file__), 'mac-artifact-evidence.py'))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class EvidenceTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = os.path.join(self.temp.name, 'artifact.zip')
        with open(self.path, 'wb') as f:
            f.write(b'example archive bytes')
        self.digest = 'sha256:' + hashlib.sha256(b'example archive bytes').hexdigest()
        self.context = dict(repository='teydra/OpenAutark', repository_id=17, run_id=42,
                            workflow_head_sha='a'*40, source_sha='b'*40,
                            upload_id=99, upload_digest=self.digest, archive_path=self.path)
        self.artifact = dict(id=99, name='mac-staging-42-1-' + 'b'*40, expired=False,
                             digest=self.digest, workflow_run=dict(id=42, repository_id=17,
                             head_repository_id=17, head_branch='main', head_sha='a'*40))

    def test_valid_distinct_workflow_and_source_sha(self):
        self.assertEqual(m.verify(self.artifact, **self.context)['artifact_id'], 99)

    def test_bad_artifact_evidence(self):
        for field, value in [('id', 100), ('id', True), ('name', 'other'), ('expired', True),
                             ('expired', None), ('digest', 'sha256:'+'0'*64), ('workflow_run', None)]:
            with self.subTest(field=field, value=value):
                artifact = copy.deepcopy(self.artifact)
                artifact[field] = value
                with self.assertRaises(ValueError):
                    m.verify(artifact, **self.context)
        for field, value in [('id', 43), ('repository_id', 18), ('head_repository_id', 18),
                             ('head_branch', 'other'), ('head_sha', 'b'*40)]:
            with self.subTest(field=field):
                artifact = copy.deepcopy(self.artifact)
                artifact['workflow_run'][field] = value
                with self.assertRaises(ValueError):
                    m.verify(artifact, **self.context)

    def test_wrong_trusted_source_is_rejected(self):
        with self.assertRaises(ValueError):
            m.verify(self.artifact, **dict(self.context, source_sha='c'*40))

    def test_bad_context_and_archive(self):
        for field, value in [('repository', 'other/repo'), ('run_id', True), ('source_sha', 'B'*40),
                             ('upload_digest', '0'*64), ('upload_id', 100),
                             ('archive_path', self.path + '.missing')]:
            with self.subTest(field=field):
                context = dict(self.context, **{field: value})
                with self.assertRaises(ValueError):
                    m.verify(self.artifact, **context)
        with open(self.path, 'wb') as f:
            f.write(b'different')
        with self.assertRaises(ValueError):
            m.verify(self.artifact, **self.context)


if __name__ == '__main__':
    unittest.main()
