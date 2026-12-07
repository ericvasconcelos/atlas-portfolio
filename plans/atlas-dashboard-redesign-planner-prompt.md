# Atlas dashboard redesign planning prompt

Act as the Atlas Portfolio `ecc-planner`. Read `AGENTS.md`, `README.md`, the relevant sections of `README-TECHNICAL.md`, the existing UI roadmap in `plans/atlas-ui-roadmap.md`, the current frontend implementation, and the approved visual exploration in `apps/web/app/design-proposals/` if it is still present. If that prototype has been removed, use the approved direction in this prompt and the redesign plan as the design reference.

Create an evidence-based implementation plan for redesigning the existing Atlas Portfolio interface as a modern portfolio dashboard. Save the plan to `plans/atlas-dashboard-redesign-plan.md`. Plan only. Do not edit application code.

## Approved direction

- Use Atlas Core as the overall visual foundation. Keep the portfolio overview calm, direct, and easy to scan.
- Bring Atlas Insight's denser metrics and data-quality details into analytical screens such as Returns, Activity, and Reconciliation.
- Use Atlas Horizon's market context strip only where it adds useful context to the selected portfolio.
- Use the approved blue-petrol, turquoise, and pale-neutral palette, with semantic financial colors reserved for positive and negative changes.
- Develop the Atlas mark from an abstract A combined with a market movement. Use a restrained, consistent icon style and an elegant, legible type system.
- Include a sidebar, responsive layouts, light and dark themes, subtle transitions, polished loading and empty states, and an option to hide portfolio values.
- Localize the interface for US English (`en-US`), Brazilian Portuguese (`pt-BR`), and Spanish (`es`). Detect the browser language when no preference is saved, fall back to `en-US` for unsupported languages, and persist the user's selected language.

## Product and engineering constraints

- Preserve the current portfolio workflows, API contracts, and financial calculations. This is a presentation and interaction redesign.
- Keep fictional demo values clearly identified. Do not present incomplete, stale, synthetic, or unavailable data as definitive portfolio value or actual performance.
- Retain price source, timestamp, data-quality, and limitation cues where they affect interpretation.
- Follow the existing Next.js app structure and installed version. Read relevant local Next.js documentation before proposing changes to its conventions.
- Plan for keyboard access, visible focus, semantic navigation and controls, chart alternatives, sufficient contrast, and reduced-motion preferences. Treat WCAG 2.2 AA as a target and do not claim conformance without evaluation.
- Keep project-authored documentation in US English. Locale catalogs may contain only the supported interface languages above.

## Plan contents

Include the user objective, scope and exclusions, acceptance criteria, current implementation findings with file references, proposed component and state boundaries, a staged implementation sequence with dependencies, material risks and mitigations, and a verification checklist using commands available in this repository. Identify the smallest coherent implementation stages and note any decisions that remain open. Ground recommendations in the current files and distinguish implemented behavior from the prototype.
