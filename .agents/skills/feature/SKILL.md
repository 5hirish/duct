---
name: feature
description: Start a new branch from origin/main. Checks for uncommitted changes and unfinished merges or rebases first, asks before touching them, and names the branch with the repo's type prefixes.
argument-hint: "<description of work>"
disable-model-invocation: true
metadata:
  internal: "true"
---

# Start New Branch

## Step 1: Get Work Description

If no argument was provided, ask the user:
- "What are you working on? (e.g., 'add user authentication', 'fix login bug', 'update docs')"

**Done when:** you have a work description, from the argument or the user's answer.

## Step 2: Check Git State

Run these commands to understand current state:

```bash
git status
git branch --show-current
git fetch origin
git rev-list --count origin/main..HEAD 2>/dev/null || echo "0"
```

Check for:
1. Unfinished merge: Look for "You have unmerged paths" or check if `.git/MERGE_HEAD` exists
2. Unfinished rebase: Check if `.git/rebase-merge` or `.git/rebase-apply` exists
3. Uncommitted changes: Look for "Changes not staged" or "Changes to be committed"
4. Current branch name
5. Commits ahead of origin/main (the count from rev-list)

**Done when:** all four commands have run, the fetch succeeded, and you know each of the five above.

## Step 3: Name the Branch

The prefixes are the ones root `AGENTS.md` lists under "Git practice in a shared repository" (`feat/`, `fix/`, `chore/`, `docs/`, `ci/`, `test/`). Pick one by the first row whose keywords appear as whole words in the description:

| Keywords | Prefix |
|----------|--------|
| fix, bug, issue, error, broken, crash, patch, hotfix, urgent, critical, emergency | `fix/` |
| docs, documentation, readme, comment | `docs/` |
| test, tests, testing, spec, coverage | `test/` |
| ci, pipeline, workflow | `ci/` |
| chore, config, build, dependency, deps, refactor, cleanup, restructure, reorganize | `chore/` |
| (none of the above: new functionality) | `feat/` |

Then convert the whole description, every word kept:
- Lowercase everything
- Replace spaces with hyphens
- Remove special characters (keep letters, numbers, hyphens)
- Put the prefix in front

Examples:
- "add user authentication" → `feat/add-user-authentication`
- "fix the login bug" → `fix/fix-the-login-bug`
- "hotfix payment crash" → `fix/hotfix-payment-crash`
- "update API docs" → `docs/update-api-docs`
- "refactor database layer" → `chore/refactor-database-layer`
- "add unit tests for auth" → `test/add-unit-tests-for-auth`
- "update CI pipeline" → `ci/update-ci-pipeline`

**Done when:** you have one branch name: a prefix from root's list, then only lowercase letters, numbers and hyphens.

## Step 4: Clear What Is in the Way (Ask First)

Root `AGENTS.md` treats changes you did not make as a stop sign. So for each case below, show the user what is there (the relevant `git status` lines) and ask before acting. If they say no, stop and leave everything as it is.

### If an unfinished merge is in progress:
Ask: "A merge is in progress on `{current-branch}`. Abort it to start fresh? (y/n)". On yes:
```bash
git merge --abort
```

### If an unfinished rebase is in progress:
Ask: "A rebase is in progress on `{current-branch}`. Abort it to start fresh? (y/n)". On yes:
```bash
git rebase --abort
```

### If uncommitted changes exist:
If every changed file is one you changed in this session, stash without asking. Otherwise list the files and ask: "These uncommitted changes are on `{current-branch}`. Stash them and bring them to the new branch? (y/n)". On yes, or for your own changes:
```bash
git stash push -m "WIP: before {prefix}/{branch-name}"
```
Remember to restore these in Step 6. Tell user: "Stashed your uncommitted changes."

**Done when:** no merge or rebase is in progress and `git status` shows a clean tree, each with the user's yes (or the changes were yours), or the user said no and you stopped.

## Step 5: Create the Branch from origin/main

### Situation A: On main with commits ahead of origin/main

The commits were made on main by accident. Move them to the new branch, then point local main back at origin/main:

```bash
# Create the branch from current HEAD (keeps the commits)
git switch -c {prefix}/{branch-name}

# Point local main back at origin/main without checking it out
git branch -f main origin/main
```

Tell user: "Moved your commits from main to `{prefix}/{branch-name}`. Main now matches origin/main."

### Situation B: Anywhere else (another branch, or main with nothing ahead)

If you are on another branch, first check whether it has unpushed commits:
```bash
git log origin/{previous-branch}..{previous-branch} --oneline 2>/dev/null | wc -l
```

- If it has unpushed commits: Keep it, and tell the user it is preserved.
- If it is fully pushed (or has no remote): Ask "You're currently on `{previous-branch}`. Do you want to delete this branch after switching? (y/n)"

```bash
# Branch straight off the fetched origin/main, never local main
git switch --no-track -c {prefix}/{branch-name} origin/main

# Only if the user chose to delete AND the branch had no unpushed commits
git branch -D {previous-branch}
```

Tell user:
- If on main: "Created `{prefix}/{branch-name}` from origin/main."
- If deleted: "Created `{prefix}/{branch-name}` from origin/main. Deleted `{previous-branch}`."
- If preserved (unpushed): "Created `{prefix}/{branch-name}` from origin/main. Preserved `{previous-branch}` (has unpushed commits)."
- If preserved (user choice): "Created `{prefix}/{branch-name}` from origin/main. (You were on `{previous-branch}`)."

**Done when:** `git branch --show-current` prints the new branch, the user has the message for your situation, in Situation A `main` matches `origin/main`, in Situation B the new branch starts at `origin/main`, and no branch with unpushed commits was deleted.

## Step 6: Restore Stashed Changes

If changes were stashed in Step 4:
```bash
git stash pop
```
Tell user: "Restored your uncommitted changes."

If stash pop fails due to conflicts:
```bash
git stash show -p
```
Tell user: "Your stashed changes had conflicts. Run `git stash show -p` to see them, then `git stash drop` after manually applying."

**Done when:** nothing was stashed, or the Step 4 stash is popped, or the user has the conflict message.

## Step 7: Confirm Success

Run and display:
```bash
git status
git log --oneline -3
```

Summary for user:
- Created branch `{prefix}/{branch-name}`
- [If applicable] Moved commits from main
- [If applicable] Restored uncommitted changes
- [If applicable] Aborted unfinished merge/rebase
- Ready to start working!

**Done when:** the output of both commands is shown and the summary lists every item that applied.
