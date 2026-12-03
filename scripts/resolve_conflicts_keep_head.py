#!/usr/bin/env python3
"""Resolve committed git-conflict blocks by keeping the HEAD (local, newest) side
and dropping the incoming side. Rationale: main head 9ae177141 is a merge of
85b858d12 (owner's Dec-3 local state, newest intent) with 6fb610de1 (Nov-23
backup snapshot); every block's HEAD side is the newer revision.
Usage: python3 scripts/resolve_conflicts_keep_head.py <file> [...]
"""
import re, sys

OPEN = re.compile(r'^<{7}( |$)')
MID = re.compile(r'^={7}\s*$')
CLOSE = re.compile(r'^>{7}( |$)')

def resolve(path: str) -> int:
    lines = open(path, encoding='utf-8', errors='surrogateescape').read().splitlines()
    out, i, blocks = [], 0, 0
    while i < len(lines):
        if OPEN.match(lines[i]):
            i += 1
            head = []
            while i < len(lines) and not MID.match(lines[i]):
                head.append(lines[i]); i += 1
            i += 1  # skip =======
            while i < len(lines) and not CLOSE.match(lines[i]):
                i += 1
            i += 1  # skip >>>>>>>
            out.extend(head)  # keep HEAD side (possibly empty = deletion conflict)
            blocks += 1
        else:
            out.append(lines[i]); i += 1
    open(path, 'w', encoding='utf-8', errors='surrogateescape').write('\n'.join(out) + '\n')
    return blocks

if __name__ == '__main__':
    total = 0
    for p in sys.argv[1:]:
        n = resolve(p)
        if n: print(f"{p}: {n} block(s) resolved (HEAD kept)")
        total += n
    print(f"TOTAL: {total} block(s) resolved")
