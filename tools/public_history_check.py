"""Scan a clone's history (or one tree) for what must never be public.

    .venv/bin/python tools/public_history_check.py <clone> [--tree <ref>]
    .venv/bin/python tools/public_history_check.py <clone> --seed-terms   # (re)write the terms file

Classes: pa3_paths, ai_trailer_msg, ai_trailer_file, forbidden_terms, unknown_email.
Output is counts plus commit ids / paths, never a matched value (rule L2). Exit 1 on any
finding, 0 when clean. Terms file: ~/.config/darts-sam/history-terms.txt, lines
`forbid:<literal>` and `allow:<email>`; a missing file stops the run, never skips a check.
--seed-terms fills it from the testers' emails / first name / account id found in every
historic version of the app-store-release and gen3.2 memory files, in-process only.
Runs on the standard library plus tools/public_export.py.
"""
import argparse
import fnmatch
import os
import re
import subprocess
import sys
import threading

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from public_export import PA3_DIRS, PA3_FILES, PA3_PREFIXES, pa3_path  # noqa: E402,F401

TERMS = os.path.expanduser('~/.config/darts-sam/history-terms.txt')
MANAGED = '.claude/pa3-managed.json'
MEMORY_GLOBS = ('.claude-state/memory/app-store-release*.md', '.claude-state/memory/gen3.2.md')

ALLOW_EMAILS = {'hello@dartssam.co.uk', 'signin@dartssam.co.uk', 'me@my-computer.local',
                'someone@else.example', 'sonicsamshop@gmail.com',  # sonicsamshop: R171
                'noreply@' + 'anthropic.com'}  # counted by the ai_trailer classes
ALLOW_SUFFIX = ('@users.noreply.github.com', 'noreply@github.com',
                # reserved documentation/test domains (RFC 2606)
                '@example.com', '@example.org', '@example.net', '.example', '.test', '.invalid', '.localhost')
# Third-party licence / copyright addresses in vendored files (allowed by path).
ALLOW_PATHS = ('web/arcade/vendor/', 'web/fonts/licences/')
ALLOW_PATH_RE = re.compile(r'(^|/)(VT323[^/]*|OFL[^/]*|FONTLOG[^/]*)$', re.I)

EMAIL = re.compile(rb'[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}')
AI = re.compile(rb'co-authored' rb'-by:[^\n]*(claude|anthropic)|generated' rb' with[^\n]{0,20}claude'
                rb'|noreply@anthropic\.com', re.I)
CAP = 40


def git(clone, *args, data=None):
    r = subprocess.run(('git', '-C', clone) + args, capture_output=True, input=data)
    if r.returncode:
        sys.exit('git %s failed: %s' % (' '.join(args[:2]), r.stderr.decode(errors='replace').strip()[:200]))
    return r.stdout


def email_ok(e, path=None):
    e = e.decode(errors='replace').lower() if isinstance(e, bytes) else e.lower()
    if e in ALLOW_EMAILS or e.endswith(ALLOW_SUFFIX) or e in EXTRA_ALLOW:
        return True
    return bool(path and (path.startswith(ALLOW_PATHS) or ALLOW_PATH_RE.search(path)))


EXTRA_ALLOW = set()


def historic(clone, glob):
    """Yield the text of every historic version of files matching glob."""
    log = git(clone, 'log', '--all', '--format=%H', '--', glob).decode().split()
    seen = set()
    for h in log:
        for p in git(clone, 'ls-tree', '--name-only', '-r', h, '--', os.path.dirname(glob)).decode().split('\n'):
            if not p or not fnmatch.fnmatch(p, glob):
                continue
            sha = git(clone, 'rev-parse', '%s:%s' % (h, p)).decode().strip()
            if sha not in seen:
                seen.add(sha)
                yield git(clone, 'cat-file', 'blob', sha).decode(errors='replace')


def seed_terms(clone):
    terms, counts = set(), {'email': 0, 'name': 0, 'account_id': 0}
    for glob in MEMORY_GLOBS:
        for text in historic(clone, glob):
            for line in text.splitlines():
                emails = [m.group().lower() for m in re.finditer(EMAIL.pattern.decode(), line)
                          if not email_ok(m.group())]
                for e in emails:
                    terms.add(e)
                    local = e.split('@')[0]
                    if local.isalpha() and len(local) >= 4:
                        terms.add(local)
                    counts['email'] += 1
                    for m in re.finditer(r'([A-Z][a-z]{3,})\s*[<(\[]\s*' + re.escape(e), line, re.I):
                        terms.add(m.group(1).lower()); counts['name'] += 1
                    for m in re.finditer(re.escape(e) + r'[>)\]]?\s*[(\-,:]\s*([A-Z][a-z]{3,})', line, re.I):
                        terms.add(m.group(1).lower()); counts['name'] += 1
                if emails or re.search(r'account|tester|apple id|user id', line, re.I):
                    for m in re.finditer(r'\b\d{6,}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b',
                                         line, re.I):
                        terms.add(m.group().lower()); counts['account_id'] += 1
    os.makedirs(os.path.dirname(TERMS), mode=0o700, exist_ok=True)
    fd = os.open(TERMS, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        f.write(''.join('forbid:%s\n' % t for t in sorted(terms)))
    os.chmod(TERMS, 0o600)
    print('seeded %d distinct terms (matches: %s) into the terms file' % (
        len(terms), ', '.join('%s %d' % kv for kv in counts.items())))


def load_terms():
    if not os.path.isfile(TERMS):
        sys.exit('terms file missing; create it with: .venv/bin/python tools/public_history_check.py <clone> --seed-terms')
    forbid = []
    for line in open(TERMS, encoding='utf-8'):
        line = line.rstrip('\n')
        if line.startswith('forbid:') and line[7:]:
            forbid.append(line[7:])
        elif line.startswith('allow:') and line[6:]:
            EXTRA_ALLOW.add(line[6:].lower())
    if not forbid:
        sys.exit('terms file has no forbid: lines; re-seed it with --seed-terms')
    parts = [(r'\b%s\b' if t[0].isalnum() and t[-1].isalnum() else '%s') % re.escape(t) for t in forbid]
    return re.compile('|'.join(parts).encode(), re.I)


def read_blobs(clone, shas):
    """Yield (sha, bytes) for each sha, one git cat-file --batch pass."""
    p = subprocess.Popen(('git', '-C', clone, 'cat-file', '--batch'), stdin=subprocess.PIPE,
                         stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)

    def feed():
        for s in shas:
            p.stdin.write(s.encode() + b'\n')
        p.stdin.close()
    threading.Thread(target=feed, daemon=True).start()
    for _ in shas:
        head = p.stdout.readline().split()
        if len(head) < 3:
            continue
        data = p.stdout.read(int(head[2]))
        p.stdout.read(1)
        yield head[0].decode(), data
    p.wait()


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('clone')
    ap.add_argument('--tree', help='scan one tree (ref) only')
    ap.add_argument('--seed-terms', action='store_true', help='write the terms file and stop')
    a = ap.parse_args()
    clone = a.clone
    if a.seed_terms:
        return seed_terms(clone)
    forbid = load_terms()

    # managed = union over every version of the managed list
    import json
    managed = set()
    for h in git(clone, 'log', '--all', '--format=%H', '--', MANAGED).decode().split():
        r = subprocess.run(('git', '-C', clone, 'show', '%s:%s' % (h, MANAGED)), capture_output=True)
        if r.returncode == 0:
            try:
                managed |= set(json.loads(r.stdout)['files'])
            except (ValueError, KeyError):
                pass

    if a.tree:
        commits = [git(clone, 'rev-parse', a.tree + '^{commit}').decode().strip()]
    else:
        commits = git(clone, 'rev-list', '--all').decode().split()
    msgs = {}
    if not a.tree:
        raw = git(clone, 'log', '--all', '--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x01')
        for rec in raw.split(b'\x01'):
            f = rec.lstrip(b'\n').split(b'\x00', 5)
            if len(f) == 6:
                msgs[f[0].decode()] = f[1:]
    else:
        raw = git(clone, 'log', '-1', '--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B', commits[0])
        f = raw.split(b'\x00', 5)
        msgs[commits[0]] = f[1:]

    found = {k: set() for k in ('pa3_paths', 'ai_trailer_msg', 'ai_trailer_file', 'forbidden_terms', 'unknown_email')}
    blob_paths = {}   # sha -> set(paths)
    ncommit = len(commits)
    last = -1
    for i, c in enumerate(commits, 1):
        m = msgs.get(c, [b'', b'', b'', b'', b''])
        ident, body = b'\n'.join(m[:4]), m[4]
        if AI.search(body):
            found['ai_trailer_msg'].add(c[:10])
        if forbid.search(ident + b'\n' + body):
            found['forbidden_terms'].add('commit ' + c[:10])
        if any(not email_ok(e.group()) for e in EMAIL.finditer(ident + b'\n' + body)):
            found['unknown_email'].add('commit ' + c[:10])
        for ent in git(clone, 'ls-tree', '-r', '-z', c).split(b'\0'):
            if not ent:
                continue
            meta, path = ent.split(b'\t', 1)
            path = path.decode(errors='replace')
            if meta.split()[1] != b'blob':
                continue
            blob_paths.setdefault(meta.split()[2].decode(), set()).add(path)
            if pa3_path(path, managed):
                found['pa3_paths'].add(path)
        if i % 10 == 0 and i != last:
            last = i
            print('PROGRESS: commits %d/%d' % (i, ncommit), flush=True)

    outside = {k: set() for k in ('forbidden_terms', 'ai_trailer_file', 'unknown_email')}
    binary = skipped = 0
    for n, (sha, data) in enumerate(read_blobs(clone, sorted(blob_paths)), 1):
        if b'\0' in data[:8000]:
            binary += 1
            continue
        paths = blob_paths[sha]
        out = [p for p in paths if not pa3_path(p, managed)]
        if AI.search(data):
            found['ai_trailer_file'].update(paths); outside['ai_trailer_file'].update(out)
        if forbid.search(data):
            found['forbidden_terms'].update(paths); outside['forbidden_terms'].update(out)
        bad = [p for p in paths if any(not email_ok(e.group(), p) for e in EMAIL.finditer(data))]
        if bad:
            found['unknown_email'].update(bad); outside['unknown_email'].update(p for p in bad if p in out)
        if n % 500 == 0:
            print('PROGRESS: blobs %d/%d' % (n, len(blob_paths)), flush=True)

    print('scanned %d commits, %d distinct blobs (%d binary skipped)' % (ncommit, len(blob_paths), binary))
    for k, v in found.items():
        print('%s: %d' % (k, len(v)))
        shown = sorted((outside[k] | {x for x in v if x.startswith('commit ')}) if k in outside else v)
        label = 'outside PA3' if k in outside else 'items'
        if k in outside:
            print('  %s: %d paths' % (label, len(outside[k])))
        for s in shown[:CAP]:
            print('   ', s)
        if len(shown) > CAP:
            print('    ... %d more' % (len(shown) - CAP))
    print('inventory (forbidden terms outside PA3 paths): %d' % len(outside['forbidden_terms']))
    for s in sorted(outside['forbidden_terms'])[:CAP]:
        print('   ', s)
    return 1 if any(found.values()) else 0


if __name__ == '__main__':
    sys.exit(main())
