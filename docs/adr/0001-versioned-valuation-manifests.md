# ADR-0001: Versioned observations and immutable valuation manifests

- **Date:** 2026-12-07
- **Status:** accepted
- **Deciders:** Atlas project maintainers

## Context

The current dashboard selects the latest price and does not preserve a valuation query's knowledge time. Corrected prices must remain distinguishable so historical calculations and later reports can be reproduced. The ledger intentionally accepts only instruments and cash in the portfolio's base currency, so the USD example must not change ledger settlement behavior.

## Decision

Keep price and FX observations append-only and identify each by instrument or currency pair, reference timestamp, version, source, quality, and system `created_at` knowledge time. Store each valuation as an immutable run with its portfolio revision, eligible ledger-entry IDs, valuation time, knowledge cutoff, selected observation IDs and versions, calculation version, calendar, and coverage in a canonical manifest with a deterministic hash.

For the synthetic demo only, use a weekday calendar with no holiday table, UTC observation timestamps at 21:00, and a two-business-day freshness window. FX pair direction is quote-currency units per one base-currency unit; USD/BRL `5.00` means BRL 5 per USD. Preserve known native values, but mark the base-currency total incomplete when an essential price or FX observation is missing or stale. Keep foreign-stock examples in isolated analytics fixtures and preserve the existing same-currency ledger rule.

## Alternatives Considered

### Overwrite the latest market observation
- **Pros**: Fewer rows and a simpler read query.
- **Cons**: A correction changes prior calculations and reports.
- **Why not**: Historical results must identify the exact revision and when the application knew it.

### Add cross-currency settlement to the ledger
- **Pros**: The foreign-stock example could use ordinary trades.
- **Cons**: It requires explicit settlement cash, FX conversion, and concurrency rules that the current ledger does not define.
- **Why not**: The roadmap defers cross-currency ledger design; an analytics fixture is sufficient for the synthetic example.

## Consequences

### Positive
- The same manifest can reproduce the same historical valuation.
- Price and FX revisions remain inspectable without rewriting prior snapshots.
- Missing and stale inputs remain visible without presenting an incomplete total as definitive.

### Negative
- Observation and snapshot tables retain more records than a latest-value-only model.
- The synthetic calendar is not an exchange holiday calendar and must not be presented as market data.

### Risks
- `created_at` records when Atlas collected an observation, not when its provider originally published it. Historical knowledge before collection is unavailable; manifests state this limit.
- A stale value can still be displayed as known native data, but its aggregate is withheld and the stale state must remain visible.
