import pytest

from app.celery_app import report_cleanup_beat_schedule
from app.modules.reports.service import configured_retention_days


def test_invalid_retention_days_fail_configuration(monkeypatch):
    monkeypatch.setenv("REPORT_RETENTION_DAYS", "thirty")

    with pytest.raises(RuntimeError, match="REPORT_RETENTION_DAYS must be a positive integer"):
        configured_retention_days()


def test_enabled_cleanup_requires_retention_days():
    with pytest.raises(
        RuntimeError,
        match="REPORT_RETENTION_DAYS must be a positive integer when REPORT_CLEANUP_ENABLED=true",
    ):
        report_cleanup_beat_schedule(cleanup_enabled=True, retention_days=None)


def test_disabled_cleanup_does_not_schedule_jobs_without_retention_policy():
    assert report_cleanup_beat_schedule(cleanup_enabled=False, retention_days=None) == {}


def test_enabled_cleanup_schedules_expiry_worker():
    schedule = report_cleanup_beat_schedule(cleanup_enabled=True, retention_days=30)

    assert set(schedule) == {"cleanup-expired-report-artifacts"}
    assert schedule["cleanup-expired-report-artifacts"]["task"] == "app.tasks.cleanup_expired_report_artifacts"
