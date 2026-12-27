# ADR-0007: Centralized `web/ui` design system

- **Status:** Accepted
- **Date:** 2026-12-22

## Context

We want a consistent look (In Time Tec theme, dark mode, accessible components), and changing the look must not require touching every feature.

## Decision

- `libs/web/ui` owns the Angular Material 3 theme, **design tokens** (CSS custom properties for colour, spacing, radius, typography, elevation) and `ag-*` wrapper components.
- **Only `web/ui` may import `@angular/material`.** Feature code uses `ag-*` components and tokens, never hard-coded colours or spacing.
- New reusable UI pieces go into `web/ui` first. Domain-specific presentational components go into `libs/web/<domain>/ui`.

## Consequences

- Restyling or replacing the UI kit is a one-library change, and features stay consistent.
- Wrappers need maintenance when Material changes. Keep them thin.
