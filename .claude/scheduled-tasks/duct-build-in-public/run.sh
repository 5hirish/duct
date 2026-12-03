#!/bin/zsh
# Daily build-in-public run, started by launchd
# (~/Library/LaunchAgents/ai.getduct.build-in-public.plist). Safe to run by
# hand: it drafts at most one idea a day and three a week, and publishes only
# the GitHub Discussions the maintainer ticked. The procedure is
# .agents/skills/build-in-public/SKILL.md, "The daily run".
#
# Local on purpose: it reads this Mac's Claude Code sessions for leads and
# writes drafts into the private GTM checkout, neither of which a cloud
# session can see. That checkout's path comes from the plist, never from
# this public file.
set -euo pipefail

# launchd starts jobs with a bare PATH; claude, gh, node and git live outside it.
export PATH="/opt/homebrew/bin:$HOME/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

: "${DUCT_GTM_DIR:?set DUCT_GTM_DIR to the private GTM checkout (the plist does)}"
social="$DUCT_GTM_DIR/docs/gtm/social"
today="$(date +%F)"

cd "${0:A:h}/../../.."   # repo root, whatever the checkout path

print -- "=== $(date -u +%Y-%m-%dT%H:%M:%SZ) build in public on $(git branch --show-current) ==="

# The image tool reads its key from the environment, and launchd has none of
# the shell's. Same keychain item ~/.zshrc exports; without it the run still
# draws cards, which need no key.
if key="$(security find-generic-password -a "$USER" -s GEMINI_API_KEY -w 2>/dev/null)"; then
  export GEMINI_API_KEY="$key"
fi
unset key

# The skill reads origin/main, so a stale ref is last week's work.
git fetch -q origin || print -- "git fetch failed; continuing on the last fetch"

# The terminal claude only self-updates when used interactively (see the
# sprint job beside this one); run anyway if the update itself fails.
claude update >/dev/null 2>&1 || print -- "claude update failed; continuing"
print -- "claude $(claude --version)"

# Headless: nobody can answer a question, so a doubt is a cut (the skill says so).
claude -p "/build-in-public daily" \
  --model "${BIP_MODEL:-claude-fable-5-2}" \
  --permission-mode auto || print -- "claude exited $?"

# Show him a new draft; a day with nothing to say stays quiet.
if [[ -f "$social/$today/posts.md" ]]; then
  osascript -e 'display notification "A draft is waiting for you to read." with title "Duct · build in public"' || true
  open "$social/$today/posts.md" || true
fi
