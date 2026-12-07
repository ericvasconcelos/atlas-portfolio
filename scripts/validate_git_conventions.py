#!/usr/bin/env python3
"""Validate Atlas branch names and Conventional Commit subjects."""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path
from typing import Iterable


BRANCH_PATTERN = re.compile(
    r"(?:feat|fix|docs|test|refactor|perf|build|ci|chore|style|revert|codex)/"
    r"[a-z0-9]+(?:-[a-z0-9]+)*\Z"
)
COMMIT_SUBJECT_PATTERN = re.compile(
    r"[a-z][a-z0-9-]*(?:\([a-z0-9][a-z0-9._/-]*\))?!?: \S(?:.*\S)?\Z"
)
ZERO_SHA_PATTERN = re.compile(r"0+\Z")


def validate_branch_name(branch_name: str) -> bool:
    return branch_name == "master" or bool(BRANCH_PATTERN.fullmatch(branch_name))


def validate_commit_message(message: str, label: str = "commit") -> bool:
    subject = message.splitlines()[0].rstrip() if message.splitlines() else ""
    if COMMIT_SUBJECT_PATTERN.fullmatch(subject):
        return True

    print(
        f"{label} has an invalid subject: {subject!r}. "
        "Use type(scope): description, with a lowercase type and optional scope or !.",
        file=sys.stderr,
    )
    return False


def run_git(*arguments: str) -> str:
    result = subprocess.run(
        ["git", *arguments],
        check=True,
        capture_output=True,
        text=True,
    )
    return result.stdout.strip()


def validate_commit_ids(commit_ids: Iterable[str]) -> bool:
    valid = True
    for commit_id in commit_ids:
        subject = run_git("show", "-s", "--format=%s", commit_id)
        valid = validate_commit_message(subject, f"Commit {commit_id[:12]}") and valid
    return valid


def commits_in_range(base: str, head: str) -> list[str]:
    if ZERO_SHA_PATTERN.fullmatch(base):
        base = "origin/master"

    merge_base = run_git("merge-base", base, head)
    commits = run_git("rev-list", "--reverse", "--topo-order", f"{merge_base}..{head}")
    return commits.splitlines() if commits else []


def validate_reference_transaction(state: str) -> bool:
    if state != "prepared":
        return True

    valid = True
    for line in sys.stdin:
        fields = line.split()
        if len(fields) != 3:
            continue

        _, new_object, reference = fields
        if not reference.startswith("refs/heads/") or ZERO_SHA_PATTERN.fullmatch(new_object):
            continue

        branch_name = reference[len("refs/heads/") :]
        if not validate_branch_name(branch_name):
            print(
                f"Branch {branch_name!r} does not follow the Atlas branch naming policy.",
                file=sys.stderr,
            )
            valid = False

    return valid


def validate_push(remote_name: str) -> bool:
    valid = True
    for line in sys.stdin:
        fields = line.split()
        if len(fields) != 4:
            continue

        _, local_sha, remote_reference, remote_sha = fields
        if not remote_reference.startswith("refs/heads/"):
            continue

        branch_name = remote_reference[len("refs/heads/") :]
        if branch_name == "master":
            print(
                "Updates and deletions of master are disabled. Open a pull request instead.",
                file=sys.stderr,
            )
            valid = False
            continue

        if ZERO_SHA_PATTERN.fullmatch(local_sha):
            continue

        if not validate_branch_name(branch_name):
            print(
                f"Branch {branch_name!r} does not follow the Atlas branch naming policy.",
                file=sys.stderr,
            )
            valid = False
            continue

        if ZERO_SHA_PATTERN.fullmatch(remote_sha):
            commit_ids = run_git(
                "rev-list",
                "--reverse",
                "--topo-order",
                local_sha,
                "--not",
                f"--remotes={remote_name}",
            ).splitlines()
        else:
            commit_ids = run_git(
                "rev-list",
                "--reverse",
                "--topo-order",
                local_sha,
                f"^{remote_sha}",
            ).splitlines()

        valid = validate_commit_ids(commit_ids) and valid

    return valid


def parse_arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)

    branch_command = commands.add_parser("branch", help="validate one branch name")
    branch_command.add_argument("name")

    commit_command = commands.add_parser("commit", help="validate a commit message file")
    commit_command.add_argument("message_file", type=Path)

    range_command = commands.add_parser("range", help="validate commits after a base revision")
    range_command.add_argument("base")
    range_command.add_argument("head")

    transaction_command = commands.add_parser(
        "reference-transaction", help="validate local branch reference updates"
    )
    transaction_command.add_argument("state")

    push_command = commands.add_parser("pre-push", help="validate branches and commits before push")
    push_command.add_argument("remote")

    return parser.parse_args()


def main() -> int:
    arguments = parse_arguments()
    if arguments.command == "branch":
        if validate_branch_name(arguments.name):
            return 0
        print(
            f"Branch {arguments.name!r} is invalid. Use <type>/<lowercase-kebab-case>, "
            "such as feat/add-import, or codex/<lowercase-kebab-case>.",
            file=sys.stderr,
        )
        return 1

    if arguments.command == "commit":
        return 0 if validate_commit_message(arguments.message_file.read_text()) else 1

    if arguments.command == "range":
        return 0 if validate_commit_ids(commits_in_range(arguments.base, arguments.head)) else 1

    if arguments.command == "reference-transaction":
        return 0 if validate_reference_transaction(arguments.state) else 1

    if arguments.command == "pre-push":
        return 0 if validate_push(arguments.remote) else 1

    return 2


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, subprocess.CalledProcessError) as error:
        print(f"Could not validate Git conventions: {error}", file=sys.stderr)
        raise SystemExit(2)
