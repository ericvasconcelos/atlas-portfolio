import sys

import pytest

from app import report_cleanup_cli


@pytest.mark.parametrize(
    ("cleanup_enabled", "retention_days"),
    [("false", "30"), ("true", "")],
)
def test_execute_requires_both_cleanup_activation_settings(monkeypatch, cleanup_enabled, retention_days):
    monkeypatch.setenv("REPORT_CLEANUP_ENABLED", cleanup_enabled)
    monkeypatch.setenv("REPORT_RETENTION_DAYS", retention_days)
    monkeypatch.setattr(sys, "argv", ["report_cleanup_cli", "--execute"])
    monkeypatch.setattr(
        report_cleanup_cli,
        "cleanup_expired_report_artifacts",
        lambda **kwargs: pytest.fail("cleanup must not execute while policy activation is incomplete"),
    )

    with pytest.raises(SystemExit) as error:
        report_cleanup_cli.main()

    assert error.value.code == 2


def test_execute_runs_only_when_both_cleanup_activation_settings_are_set(monkeypatch, capsys):
    monkeypatch.setenv("REPORT_CLEANUP_ENABLED", "true")
    monkeypatch.setenv("REPORT_RETENTION_DAYS", "30")
    monkeypatch.setattr(sys, "argv", ["report_cleanup_cli", "--execute"])
    calls = []
    monkeypatch.setattr(
        report_cleanup_cli,
        "cleanup_expired_report_artifacts",
        lambda **kwargs: calls.append(kwargs) or {"candidates": 1, "cleared": 1, "skipped": 0, "failed": 0},
    )

    report_cleanup_cli.main()

    assert calls == [{"batch_size": 100, "dry_run": False}]
    assert capsys.readouterr().out.strip() == "mode=execute candidates=1 cleared=1 skipped=0 failed=0"


def test_dry_run_remains_available_before_policy_activation(monkeypatch, capsys):
    monkeypatch.delenv("REPORT_CLEANUP_ENABLED", raising=False)
    monkeypatch.delenv("REPORT_RETENTION_DAYS", raising=False)
    monkeypatch.setattr(sys, "argv", ["report_cleanup_cli", "--dry-run"])
    calls = []
    monkeypatch.setattr(
        report_cleanup_cli,
        "cleanup_expired_report_artifacts",
        lambda **kwargs: calls.append(kwargs) or {"candidates": 0, "cleared": 0, "skipped": 0, "failed": 0},
    )

    report_cleanup_cli.main()

    assert calls == [{"batch_size": 100, "dry_run": True}]
    assert capsys.readouterr().out.strip() == "mode=dry-run candidates=0 cleared=0 skipped=0 failed=0"
