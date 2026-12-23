"""Runs a script of this folder under "python -I", which reads no code from the folder it is started in and none beside the script:
python -I go.py speak.py piper ...
Owns: that the scripts here find each other. Never: a folder with downloads on the path.
"""
import os, runpy, sys

here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)
sys.argv = sys.argv[1:]
runpy.run_path(os.path.join(here, os.path.basename(sys.argv[0])), run_name="__main__")
