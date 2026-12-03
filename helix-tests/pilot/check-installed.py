"""Check package identity in the installed pilot, including nested dependencies."""
import json
import os
from pathlib import Path

root = Path.cwd()
blocked = {"quill", "elliptic", "polotno", "@postiz/wallets"}
for package in blocked:
    if f'  {package}@' in (root / 'pnpm-lock.yaml').read_text():
        raise SystemExit(f'Excluded dependency in lockfile: {package}')

installed = set()
for directory, children, files in os.walk(root):
    children[:] = [name for name in children if name != '.git']
    path = Path(directory)
    if 'node_modules' not in path.parts or 'package.json' not in files:
        continue
    if not (path.parent.name == 'node_modules' or path.parent.name.startswith('@')):
        continue
    name = json.loads((path / 'package.json').read_text()).get('name')
    if name in blocked:
        raise SystemExit(f'Excluded package installed at {path}')
    installed.add(name)
if not {'next', 'react'}.issubset(installed):
    raise SystemExit('Expected installed frontend packages were missing')
print(f'Checked {len(installed)} distinct installed package names')
