import ast, re, sys
import numpy as np
RATE = 16000
src = open(sys.argv[1], encoding='utf8').read()
for node in ast.parse(src).body:
    if isinstance(node, ast.FunctionDef) and node.name == 'voice_of' or isinstance(node, ast.Assign) and getattr(node.targets[0], 'id', '') == 'TUNE':
        exec(ast.get_source_segment(src, node))
for vowel in 'mao':
    v = voice_of(TUNE, vowel)
    print(vowel, len(v) / RATE, 'finite', np.isfinite(v).all(), 'peak', abs(v).max(), 'rms', round(float(np.sqrt((v ** 2).mean())), 3))
    assert np.isfinite(v).all() and .1 < np.sqrt((v ** 2).mean()) < .7, vowel
