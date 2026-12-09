import pytest

from app.modules.identity.router import workspace_return_path


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("/portfolios", "/portfolios"),
        ("/portfolios/portfolio-a/activity?view=ledger", "/portfolios/portfolio-a/activity?view=ledger"),
        ("https://example.com/portfolios", None),
        ("//example.com/portfolios", None),
        ("/settings", None),
        ("/portfolios/../settings", None),
        ("/portfolios/%2e%2e/settings", None),
        ("/portfolios%5c%5cexample.com", None),
        ("/portfolios/%0d%0aLocation:%20https://example.com", None),
    ],
)
def test_workspace_return_path_is_limited_to_internal_portfolio_routes(value, expected):
    assert workspace_return_path(value) == expected
