---
name: concurrent-sessions-share-index
description: "Other Claude sessions often work in this same folder on main at the same time; the git index is shared, so commit from a private index"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 0a4a6094-4a7c-4c42-8d1f-12764da9b7f7
  modified: 2026-11-21T23:56:02.460Z
---

Sam often runs more than one Claude session in /Users/sam/DevWork/Personal/darts-sam at once, all committing straight to main. On 2026-11-21 a training-games session and the phone-camera session each swept the other's staged or uncommitted work into their own commits (82916f5 took Bob's 27, and 572d48c took phone hooks that were later reverted).

**Why:** the git index and working tree are shared. Running `git add` on your own files still commits whatever the other session already staged.

**How to apply:**
- Build each commit from a private index: `GIT_INDEX_FILE=<tmp> git read-tree HEAD`, add only your files (for shared files like web/app.js, add a patch of only your hunks applied onto HEAD's copy), commit, then `git reset -- <your files>` in the real index.
- Check `git diff --cached --stat` before every commit.
- Expect unrelated test failures from the other session's work in progress. Name them, but don't fix them.
- Your own uncommitted edits can be committed and pushed by another session at any moment, half done. On 2026-11-21 commit 918fd1e (achievements) took a bot change part-way through: the new rule in web/games/x01.js without the re-tuned table in web/bot.js, which fails tests/bot.test.mjs on its own and reached origin/main. So make the edits of a multi-file change in an order where no half of it is broken (or all in one go), run `git log -3` and `git status` again before reporting, and tell Sam if a half landed.

Related: [[phone-camera-scoring]]
