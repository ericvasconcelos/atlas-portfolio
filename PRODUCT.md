# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Investors and analysts are equally prioritized. Investors track portfolio value, review transactions, and simulate trades before deciding how to allocate assets. Analysts compare portfolios they are authorized to access, reconcile statements, and prepare verifiable reports. Administrators manage members, permissions, and data sources and monitor import failures as a supporting audience.

## Product Purpose

Atlas Portfolio helps users understand what a portfolio is worth, why its value changed, and what would happen if a trade were made. Success means users can follow a portfolio from deposit through transaction review and reconciliation, then evaluate a trade with clear inputs and an auditable report.

## Positioning

Atlas connects portfolio activity, dated and sourced market data, cash reconciliation, and frozen-input trade simulations. A simulation and its reproducible report explain a possible decision without changing the actual ledger.

## Operating Context

The current product is a local demonstration. Users record or import transactions, inspect portfolio value, cash, positions, costs and data quality, reconcile against a statement, and simulate one purchase or sale with an explicit fee. Analysts use authorized portfolio access and reports to review results.

## Capabilities and Constraints

- The demo uses fictional transactions, market data, and local demonstration accounts. Market data is identified by source and date.
- All orders are simulated; the application does not place trades or mutate a portfolio ledger when a simulation is submitted.
- The first delivery supports exchange-traded assets, configured currencies, transaction imports, cash reconciliation, one-trade simulations, and reproducible reports of completed simulations.
- The Returns demonstration does not claim actual returns for the selected portfolio. Broader return attribution, rebalancing, risk measures, and portfolio comparisons remain future work until their required inputs and accounting rules are supported.
- The interface supports `en-US`, `pt-BR`, and `es`. With no saved language, use the browser language and fall back to `en-US`. With no saved color-mode choice, follow the operating system theme. Persist explicit preferences across visits and authentication flows.
- Portfolio information is private to an authorized user and organization. Authorization is deny-by-default and considers role, resource, ownership, and action.

## Brand Commitments

Use the Atlas Portfolio name and official project mark. Keep product claims clear about fictional demonstration data and simulated trades. Use the Atlas Core direction established in `plans/atlas-dashboard-redesign-plan.md`; keep user-facing copy in the locale catalogs and project documentation in US English.

## Evidence on Hand

- `README.md` documents the local demo, product roles, supported workflows, demo limitations, and fictional accounts.
- `README-TECHNICAL.md` records architecture, financial rules, security expectations, accessibility requirements, and acceptance criteria.
- `plans/atlas-dashboard-redesign-plan.md` defines the Atlas Core direction for the dashboard and public surfaces.
- The repository contains the Atlas mark and localized web and Keycloak interface strings. Demo content is fictional; do not invent customer endorsements, performance claims, market coverage, or production usage evidence.

## Product Principles

- Make portfolio value changes traceable to activity and dated source data.
- Keep possible trades separate from confirmed ledger activity.
- State the limits and provenance of demo data and analytical results.
- Protect portfolio information through explicit authorization and session boundaries.
- Make core workflows usable with localization, keyboard navigation, visible focus, and responsive layouts.

## Accessibility & Inclusion

Target WCAG 2.2 AA. Use semantic structure, full keyboard navigation, visible and predictable focus, accessible form labels and errors, sufficient contrast, zoom support, and respect for reduced motion. Do not claim conformance without a full evaluation.
