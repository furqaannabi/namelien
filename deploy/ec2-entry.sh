#!/usr/bin/env bash
# Installed on the EC2 host as ~/bin/namelien-deploy and set as the forced
# command of the GitHub deploy key, so that key can only run this. It updates
# the checkout to origin/main, then runs the deploy script from the new commit.
set -euo pipefail
cd "$HOME/namelien"
before=$(git rev-parse HEAD)
git fetch --quiet origin main
git merge --quiet --ff-only origin/main
after=$(git rev-parse HEAD)
mode=changed
[ "${SSH_ORIGINAL_COMMAND:-}" = "deploy all" ] && mode=all
exec bash deploy/ec2-deploy.sh "$before" "$after" "$mode"
