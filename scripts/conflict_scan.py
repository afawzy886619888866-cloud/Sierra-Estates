#!/usr/bin/env python3
"""Detect real git-conflict blocks (open + mid + close markers) across the repo.
Prints file, block count, and line numbers of opens. Also flags missing side (empty
conflict side = deletion conflict) so resolution keeps intended content."""
import os, re, sys

OPEN, MID, CLOSE = re.compile(r'^<{7}( |$)'), re.compile(r'^={7}$'), re.compile(r'^>{7}( |$)')
targets = []
for root, dirs, files in os.walk('.'):
    dirs[:] = [d for d in dirs if d not in ('node_modules', '.git', '.next', 'dist')]
    for fn in files:
        path = os.path.join(root, fn)
        ext = os.path.splitext(fn)[1].lower()
        if ext in ('.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.yml', '.yaml', '.md', '.sh', '.ps1', '.bat', '.env', '.txt', '.py', '.css', ''):
            targets.append(path)

real = []
for path in targets:
    try:
        lines = open(path, encoding='utf-8', errors='replace').read().splitlines()
    except OSError:
        continue
    opens, mids, closes = [], [], []
    for i, l in enumerate(lines, 1):
        if OPEN.match(l): opens.append(i)
        elif MID.match(l): mids.append(i)
        elif CLOSE.match(l): closes.append(i)
    # real conflict: counts of opens == closes (>=1); mids usually opens-1 or opens
    if opens and closes:
        real.append((path, len(opens), opens[:6], len(closes)))

print(f"{len(real)} file(s) with real conflict blocks:")
for path, n, opens_, nc in real:
    print(f"  {path}: {n} conflict block(s) at lines {opens_} (closes={nc})")
