import copy
import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location('policy', pathlib.Path(__file__).with_name('mac-provenance.py'))
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)

class Provenance(unittest.TestCase):
    def setUp(self):
        self.sha = 'a' * 40
        self.workflow = {'id': 42, 'path': p.WORKFLOW, 'state': 'active'}
        self.run = {'id': 99, 'workflow_id': 42, 'path': p.WORKFLOW, 'event': 'push',
                    'head_branch': 'main', 'head_sha': self.sha, 'status': 'completed',
                    'conclusion': 'success', 'repository': {'full_name': p.REPOSITORY},
                    'head_repository': {'full_name': p.REPOSITORY}}
    def check(self, **kw):
        args = dict(tag='v1.2.3', commit=self.sha, main_tip='b'*40,
                    is_ancestor=True, workflow=self.workflow, run=self.run)
        args.update(kw)
        return p.verify(**args)
    def test_good(self):
        self.assertEqual(self.check()['run_id'], 99)
    def test_bad_inputs(self):
        for args in ({'tag':'main'}, {'tag':'v1.2.3;echo'}, {'commit':'abc'},
                     {'main_tip':'x'*40}, {'is_ancestor':False}, {'is_ancestor':1}):
            with self.subTest(args=args), self.assertRaises(ValueError): self.check(**args)
    def test_bad_run(self):
        for field, value in [('event','workflow_dispatch'), ('head_branch','feature'),
                ('head_sha','c'*40), ('status','in_progress'), ('conclusion','failure'),
                ('workflow_id',43), ('path','.github/workflows/other.yml'), ('id',0),
                ('repository',{'full_name':'evil/fork'}), ('head_repository',{'full_name':'evil/fork'})]:
            run = copy.deepcopy(self.run); run[field] = value
            with self.subTest(field=field), self.assertRaises(ValueError): self.check(run=run)
    def test_bad_workflow(self):
        for field, value in [('path','elsewhere'), ('state','disabled_manually'), ('id',True)]:
            workflow = self.workflow.copy(); workflow[field] = value
            with self.subTest(field=field), self.assertRaises(ValueError): self.check(workflow=workflow)

if __name__ == '__main__': unittest.main()
