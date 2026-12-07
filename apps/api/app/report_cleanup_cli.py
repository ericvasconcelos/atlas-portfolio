"""Run a report-artifact cleanup preview or an explicit cleanup batch."""

import argparse
import os

from app.modules.reports.cleanup import DEFAULT_BATCH_SIZE, MAX_BATCH_SIZE, cleanup_expired_report_artifacts
from app.modules.reports.service import configured_retention_days


def main() -> None:
    parser = argparse.ArgumentParser(description="Preview or remove expired report artifacts.")
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--dry-run", action="store_true", help="Preview candidates without storage writes or deletes.")
    action.add_argument("--execute", action="store_true", help="Delete expired report artifacts in this batch.")
    parser.add_argument(
        "--batch-size",
        type=int,
        default=DEFAULT_BATCH_SIZE,
        choices=range(1, MAX_BATCH_SIZE + 1),
        metavar=f"1-{MAX_BATCH_SIZE}",
    )
    arguments = parser.parse_args()
    if arguments.execute:
        if os.getenv("REPORT_CLEANUP_ENABLED", "false").lower() != "true":
            parser.error("--execute requires REPORT_CLEANUP_ENABLED=true")
        try:
            retention_days = configured_retention_days()
        except RuntimeError as error:
            parser.error(str(error))
        if retention_days is None:
            parser.error("--execute requires a positive REPORT_RETENTION_DAYS value")
    result = cleanup_expired_report_artifacts(batch_size=arguments.batch_size, dry_run=not arguments.execute)
    mode = "execute" if arguments.execute else "dry-run"
    print(
        f"mode={mode} candidates={result['candidates']} cleared={result['cleared']} "
        f"skipped={result['skipped']} failed={result['failed']}"
    )


if __name__ == "__main__":
    main()
