# ADR-0003: Constant-quantity return attribution

- **Date:** 2026-12-07
- **Status:** accepted
- **Deciders:** Atlas project maintainers

## Context

The first return explanation needs an additive bridge in the portfolio's currency. Price and FX changes interact for foreign holdings, while deposits and withdrawals change portfolio value without representing investment performance. The current ledger has no distinct dividend or distribution entry type, so a deposit cannot safely be treated as income.

## Decision

For a period with constant quantity `q`, starting and ending prices `P0` and `P1`, and FX rates quoted as portfolio-currency units per one instrument-currency unit, calculate:

- Price effect: `q × (P1 − P0) × FX0`.
- FX effect: `q × P1 × (FX1 − FX0)`.
- Investment gain: price effect + FX effect − explicit fees + supported income.

The FX component receives the price/FX interaction. External cash flows are reported separately and excluded from investment gain. The first synthetic example uses a period-end BRL 100 deposit and an explicit zero-income assumption. It does not claim to calculate time-weighted or money-weighted return.

Preserve source IDs and versions for the selected price and FX inputs. If an essential FX input is missing, retain known input and fee states but mark attribution incomplete and withhold the definitive gain and value change. Round displayed monetary components to cents; assign any residual cent needed for additivity to FX, keeping the components equal to the rounded opening/closing value bridge.

## Alternatives Considered

### Attribute the interaction term to price
- **Pros**: The price effect can be calculated at the ending FX rate.
- **Cons**: It changes the stated meaning of both components and complicates comparisons with the chosen starting-FX price effect.
- **Why not**: The demo uses starting FX for price and assigns the interaction to FX consistently.

### Treat deposits as income or part of investment gain
- **Pros**: The accounting bridge could use one cash-change category.
- **Cons**: A deposit is an external flow, not return; the current ledger also cannot identify dividend income separately.
- **Why not**: External flows remain a distinct displayed input. Income is included only when a supported source exists.

### Show the synthetic foreign example as the selected portfolio's result
- **Pros**: The explanation would appear directly connected to a user's holdings.
- **Cons**: The current ledger rejects cross-currency instruments, and the example fixture is not that portfolio's history.
- **Why not**: The interface labels the example as fictional and isolated from the selected portfolio.

## Consequences

### Positive

- Price, FX, fee, and income components can be reconciled to the displayed gain.
- Deposits change portfolio value while remaining excluded from investment gain.
- The same observation IDs and versions explain the synthetic result.

### Negative

- Constant quantity does not model trades during a period or calculate common portfolio return measures.
- Real income remains unsupported until the ledger distinguishes distributions from external deposits.

### Risks

- Rounding residual allocation can make the displayed FX component differ by one cent from its unrounded formula. The method and rule are part of the calculation version.
- The synthetic sample may be mistaken for real portfolio performance unless its fictional status remains visible.
