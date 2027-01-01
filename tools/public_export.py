"""Build GitHub's code-only copy of main on local branch `public`.

The PA3 notes (plans, logs, memory, rules, cookbook, agent files) stay committed
on main, on this Mac only. GitHub gets `public`: main's tree minus those paths,
one commit per export, parented on GitHub's main so its history stays linear and
never needs a force-push. Nothing here pushes; after an export, `git push origin`
sends `public` to GitHub's main (set up once with --setup).

    .venv/bin/python tools/public_export.py --setup   # once per clone of the folder
    .venv/bin/python tools/public_export.py           # export, then: git push origin

Runs on the standard library only; never touches the working tree or git's index.
"""
import argparse
import datetime
import json
import os
import subprocess
import sys

# Paths that are PA3's, not the app's. Directories end with '/'.
PA3_DIRS = ('.claude-state/', '.claude/', 'phase-ends/', 'rules/', 'cookbook/',
            'research/', 'templates/', 'docs/retired/')
PA3_FILES = ('HOW_WE_WORK.md', 'GENERATION_PLAN.md', 'CLAUDE.md', 'PROJECT_CONTEXT.md')
PA3_PREFIXES = ('docs/PRE_PA3_',)
# Kept back too: pictures of a real board, not approved for publishing (tests/test_pullout.py skips without them).
PRIVATE_DIRS = ('tests/frames/pullout/',)
MANAGED = '.claude/pa3-managed.json'  # PA3's own file list (agents, skills, tools, templates)
# The pre-push hook refuses a push to GitHub whose tip still holds any of these.
SENTINELS = ('phase-ends', '.claude-state', '.claude', 'HOW_WE_WORK.md', 'CLAUDE.md', 'rules', 'cookbook',
             'tests/frames/pullout')

HOOK = """#!/bin/sh
# Installed by tools/public_export.py --setup. GitHub gets the code-only copy
# (branch public); main keeps the PA3 notes and stays on this Mac.
[ "$2" = "$(git config --get remote.origin.url)" ] || exit 0
while read lref lsha rref rsha; do
  case "$lsha" in *[!0]*) ;; *) continue ;; esac
  for p in %s; do
    if git cat-file -e "$lsha:$p" 2>/dev/null; then
      echo "Refused: $lref holds PA3 notes ($p) and must not go to GitHub." >&2
      echo "Run: .venv/bin/python tools/public_export.py   then: git push origin" >&2
      exit 1
    fi
  done
done
exit 0
""" % ' '.join(SENTINELS)


def git(*args, env=None, check=True, data=None):
    r = subprocess.run(('git',) + args, capture_output=True, env=env, input=data)
    if check and r.returncode:
        sys.exit('git %s failed: %s' % (' '.join(args), r.stderr.decode().strip()))
    return r.stdout.decode().strip() if data is None or isinstance(data, bytes) else r.stdout


def rev(name):
    r = subprocess.run(('git', 'rev-parse', '--verify', '-q', name + '^{commit}'), capture_output=True)
    return r.stdout.decode().strip() or None


def is_ancestor(a, b):
    return subprocess.run(('git', 'merge-base', '--is-ancestor', a, b)).returncode == 0


def pa3_path(path, managed):
    return (path in managed or path in PA3_FILES or path.startswith(PA3_DIRS)
            or path.startswith(PA3_PREFIXES) or path.startswith(PRIVATE_DIRS))


def public_tree(source):
    """Write main's tree minus the PA3 paths; return (tree sha, kept, dropped)."""
    managed = set(json.loads(git('show', '%s:%s' % (source, MANAGED)))['files'])
    entries = git('ls-tree', '-r', '-z', source).split('\0')
    keep = [e for e in entries if e and not pa3_path(e.split('\t', 1)[1], managed)]
    index = git('rev-parse', '--git-path', 'public-export.index')
    env = dict(os.environ, GIT_INDEX_FILE=os.path.abspath(index))
    try:
        git('read-tree', '--empty', env=env)
        git('update-index', '-z', '--index-info', env=env, data=('\0'.join(keep) + '\0').encode())
        tree = git('write-tree', env=env)
    finally:
        if os.path.exists(index):
            os.remove(index)
    for p in SENTINELS:
        if subprocess.run(('git', 'cat-file', '-e', '%s:%s' % (tree, p)), capture_output=True).returncode == 0:
            sys.exit('internal error: %s is still in the public tree' % p)
    return tree, len(keep), len([e for e in entries if e]) - len(keep)


def setup():
    git('config', 'remote.origin.push', 'refs/heads/public:refs/heads/main')
    # A pull on main must never merge GitHub's code-only history (it deletes the notes).
    for key in ('branch.main.remote', 'branch.main.merge'):
        git('config', '--unset', key, check=False)
    hook = git('rev-parse', '--git-path', 'hooks/pre-push')
    os.makedirs(os.path.dirname(hook), exist_ok=True)
    with open(hook, 'w') as f:
        f.write(HOOK)
    os.chmod(hook, 0o755)
    print('set up: `git push origin` now sends branch public to GitHub main;')
    print('the pre-push hook (%s) refuses anything holding PA3 notes.' % hook)


def export(source, fetch, on_github):
    if fetch:
        git('fetch', 'origin', 'main')
    base, public, src = rev('origin/main'), rev('public'), rev(source)
    if not (base and src):
        sys.exit('need origin/main and %s (try without --no-fetch)' % source)
    if public and is_ancestor(base, public):
        parent = public  # exports not pushed yet chain on
    elif not public or is_ancestor(base, src) or on_github:
        parent = base
    else:
        new = git('log', '--oneline', '%s..%s' % (public, base))
        sys.exit('GitHub main has commits this Mac has not exported:\n%s\n'
                 'Bring their changes into main, then rerun with --on-github.' % new)
    tree, kept, dropped = public_tree(src)
    if tree == git('rev-parse', parent + '^{tree}'):
        print('nothing new: public (%s) already matches %s' % (parent[:7], source))
        if parent != public:
            git('update-ref', 'refs/heads/public', parent)
        return
    msg = 'Update the code (%s)' % datetime.date.today().isoformat()
    commit = git('commit-tree', tree, '-p', parent, '-m', msg)
    git('update-ref', 'refs/heads/public', commit, *([public] if public else []))
    print('public = %s on %s: %d files kept, %d PA3 files left out.' % (commit[:7], parent[:7], kept, dropped))
    print('Now: git push origin')


def main():
    ap = argparse.ArgumentParser(
        description='Build the code-only copy of main on branch public (main minus the PA3 '
                    'notes, parented on origin/main). Never pushes: after it, run `git push origin`.')
    ap.add_argument('--setup', action='store_true',
                    help='once per folder: make `git push origin` push public to GitHub main, '
                         'install the pre-push hook that refuses PA3 notes, unset main\'s upstream')
    ap.add_argument('--no-fetch', action='store_true', help='skip `git fetch origin main` first')
    ap.add_argument('--on-github', action='store_true',
                    help='build on GitHub main even though it has commits not exported from here '
                         '(after bringing their changes into main)')
    ap.add_argument('--source', default='main', help='branch to export (default main)')
    a = ap.parse_args()
    os.chdir(git('rev-parse', '--show-toplevel'))
    if a.setup:
        setup()
    else:
        export(a.source, not a.no_fetch, a.on_github)


if __name__ == '__main__':
    main()
