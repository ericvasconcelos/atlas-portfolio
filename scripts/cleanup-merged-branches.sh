#!/usr/bin/env bash
set -uo pipefail

usage() {
  printf 'Usage: %s [--dry-run]\n' "${0##*/}" >&2
}

dry_run=false
case "${1:-}" in
  "") ;;
  --dry-run) dry_run=true ;;
  *) usage; exit 2 ;;
esac
if (( $# > 1 )); then
  usage
  exit 2
fi

if ! repository_root=$(git rev-parse --show-toplevel 2>/dev/null); then
  printf 'Not inside an Atlas Git repository.\n' >&2
  exit 2
fi
cd "$repository_root" || exit 2

base_ref=$(git symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null || printf 'origin/master')
if ! git rev-parse --verify --quiet "${base_ref}^{commit}" >/dev/null; then
  printf 'Cannot find the default branch at %s; fetch origin before cleanup.\n' "$base_ref" >&2
  exit 2
fi

branch_pattern='^(feat|fix|docs|test|refactor|perf|build|ci|chore|style|revert)/[a-z0-9]+(-[a-z0-9]+)*$'
current_branch=$(git symbolic-ref --quiet --short HEAD 2>/dev/null || true)
deleted_count=0
retained_count=0

branch_is_checked_out() {
  local branch_name=$1
  git worktree list --porcelain | awk -v expected="branch refs/heads/$branch_name" '$0 == expected { found = 1 } END { exit found ? 0 : 1 }'
}

branch_is_integrated() {
  local branch_ref=$1
  local cherry_output

  if git merge-base --is-ancestor "$branch_ref" "$base_ref"; then
    return 0
  fi

  # Patch equivalence safely covers rebased PRs while avoiding guesses about
  # squash merges or branches that contain merge commits.
  if [[ -n $(git rev-list --merges "$base_ref..$branch_ref" 2>/dev/null) ]]; then
    return 1
  fi
  cherry_output=$(git cherry "$base_ref" "$branch_ref" 2>/dev/null) || return 1
  [[ -n "$cherry_output" ]] || return 1
  ! grep -q '^+' <<<"$cherry_output"
}

while IFS= read -r branch_name; do
  [[ "$branch_name" =~ $branch_pattern ]] || continue
  [[ "$branch_name" == "$current_branch" ]] && continue

  # Do not remove a branch while any linked worktree still has it checked out.
  if branch_is_checked_out "$branch_name"; then
    retained_count=$((retained_count + 1))
    continue
  fi

  upstream_remote=$(git config --get "branch.${branch_name}.remote" 2>/dev/null || true)
  upstream_merge=$(git config --get "branch.${branch_name}.merge" 2>/dev/null || true)
  [[ -n "$upstream_remote" && "$upstream_remote" != "." ]] || continue
  [[ "$upstream_merge" == refs/heads/* ]] || continue

  upstream_ref="refs/remotes/${upstream_remote}/${upstream_merge#refs/heads/}"
  if git show-ref --verify --quiet "$upstream_ref"; then
    continue
  fi

  branch_ref="refs/heads/$branch_name"
  if ! branch_is_integrated "$branch_ref"; then
    retained_count=$((retained_count + 1))
    continue
  fi

  if [[ "$dry_run" == true ]]; then
    printf 'Would delete merged local branch %s (upstream %s is gone).\n' "$branch_name" "$upstream_ref"
    deleted_count=$((deleted_count + 1))
    continue
  fi

  if git merge-base --is-ancestor "$branch_ref" "$base_ref"; then
    if git branch -d -- "$branch_name" >/dev/null; then
      printf 'Deleted merged local branch %s.\n' "$branch_name"
      deleted_count=$((deleted_count + 1))
    else
      printf 'Could not delete local branch %s.\n' "$branch_name" >&2
      retained_count=$((retained_count + 1))
    fi
  elif git branch -D -- "$branch_name" >/dev/null; then
    printf 'Deleted rebased local branch %s (all commits are in %s).\n' "$branch_name" "$base_ref"
    deleted_count=$((deleted_count + 1))
  else
    printf 'Could not delete local branch %s.\n' "$branch_name" >&2
    retained_count=$((retained_count + 1))
  fi
done < <(git for-each-ref --format='%(refname:short)' refs/heads)

if (( deleted_count == 0 )); then
  printf 'No eligible merged local branches found.\n'
elif [[ "$dry_run" == true ]]; then
  printf 'Dry run: %d local branch(es) eligible for deletion.\n' "$deleted_count"
else
  printf 'Deleted %d merged local branch(es).\n' "$deleted_count"
fi

if (( retained_count > 0 )); then
  printf 'Retained %d branch(es) that are checked out or not fully integrated.\n' "$retained_count"
fi
