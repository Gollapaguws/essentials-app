#!/usr/bin/env bash
# Deploy `main` to the VPS (/opt/essentials/app).
#
# This only brings the checkout onto main; every build, restart and gate lives
# in scripts/deploy-current.sh, which the post-commit hook runs too. Keep them
# in one place or the two paths drift and one of them ships something untested.
set -eo pipefail
cd "$(dirname "$0")/.."

git fetch origin --prune
git checkout main
git reset --hard origin/main
git log --oneline -1

exec scripts/deploy-current.sh
