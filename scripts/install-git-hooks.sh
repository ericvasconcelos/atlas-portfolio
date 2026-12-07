#!/usr/bin/env bash
set -euo pipefail

repository_root=$(git rev-parse --show-toplevel)
git -C "$repository_root" config --local core.hooksPath .githooks
git -C "$repository_root" config --local fetch.prune true
printf 'Installed Atlas Git hooks for %s\n' "$repository_root"
