#!/bin/sh
# Push, then prove the remote actually has the commit before any smoke check runs.
#
# A commit that lands locally but never reaches GitHub means production is a
# commit behind what you think you shipped, and nothing else in the sequence
# would say so. The shell setup owns `origin`, so the push target is spelled
# out here over SSH (the https remote cannot authenticate in this sandbox).
# Usage:
#   sh scripts/push-verified.sh                 # push main to main
#   sh scripts/push-verified.sh main other      # push local main to the other branch
set -eu

SRC="${1:-main}"
DEST="${2:-$SRC}"
REMOTE="${FORSALE_REMOTE:-git@github.com:mohamedawnyelsaby/Forsale.git}"

: "${FORSALE_DEPLOY_KEY:=$HOME/.ssh/forsale_deploy}"
GIT_SSH_COMMAND="ssh -i $FORSALE_DEPLOY_KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=no"
export GIT_SSH_COMMAND

git push "$REMOTE" "$SRC:$DEST"

local_head=$(git rev-parse "$SRC")
remote_head=$(git ls-remote "$REMOTE" "refs/heads/$DEST" | cut -f1)

if [ "$local_head" != "$remote_head" ]; then
  echo "PUSH NOT CONFIRMED on $DEST" >&2
  echo "  local  $SRC  $local_head" >&2
  echo "  remote $DEST $remote_head" >&2
  exit 1
fi

echo "push confirmed: $DEST is $local_head"
