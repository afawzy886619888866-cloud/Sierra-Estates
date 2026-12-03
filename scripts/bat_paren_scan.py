#!/usr/bin/env python3
"""Find unescaped parentheses in echo lines inside parenthesized blocks in .bat files.
Mirrors the bug PR #161 fixes; flags any instance the PR missed (run against main)."""
import os, re, sys

hits = []
for root, dirs, files in os.walk('.'):
    dirs[:] = [d for d in dirs if d != 'node_modules' and not d.startswith('.git')]
    for fn in files:
        if not fn.lower().endswith('.bat'):
            continue
        path = os.path.join(root, fn)
        try:
            lines = open(path, encoding='utf-8', errors='replace').read().splitlines()
        except OSError:
            continue
        depth = 0  # parenthesized block nesting
        for i, line in enumerate(lines, 1):
            s = line.strip()
            low = s.lower()
            # crude block tracker: count block parens on if/for lines
            if low.startswith('if ') or low.startswith('else') or low.startswith('for '):
                # line ends with ( -> opens block
                if s.endswith('('):
                    depth += 1
                continue
            if s == ')':
                depth = max(0, depth - 1)
                continue
            if depth > 0 and low.startswith('echo'):
                # strip echo and look for unescaped parens
                text = s[4:]
                unesc = re.sub(r'\^[()]', '', text)  # remove escaped ones
                if '(' in unesc or ')' in unesc:
                    hits.append(f"{path}:{i}: {s[:95]}")
print('\n'.join(hits) if hits else 'CLEAN: no unescaped parens in echo-inside-block lines')
print(f"scanned {sum(1 for _ in open(__file__))and 0 or 0}" if False else "")
