# Contributing to AccessForge

Thank you for improving AccessForge. Accessibility and agent safety changes need observable behavior, not only a code diff.

## Development setup

```bash
corepack enable
pnpm install --frozen-lockfile
uv sync --project apps/api --extra dev --extra artifacts --extra postgres
```

Use a focused branch and keep generated evidence, browser recordings, `.env`, credentials, Terraform state and plans out of Git. Do not modify benchmark `before` behavior without updating its contract documentation and tests.

## Required checks

```bash
pnpm check
pnpm check:api
pnpm benchmark # when browser, focus, modal or benchmark behavior changes
```

Infrastructure changes should also run `terraform fmt -check`, `terraform validate` and a reviewed `terraform plan` from `infra/alibaba/terraform`. A plan can create billable resources; CI must never apply it automatically from an untrusted pull request.

## Pull request expectations

- Explain the user barrier and the journey it blocks.
- Link behavioral, DOM/accessible-name, visual and source evidence where relevant.
- Keep the patch minimal and note any migration or rollback path.
- Add or update unit, integration and journey tests.
- State security/privacy impact, especially for URL fetching, repository writes, model prompts, logs and evidence.
- Never include real user data, API keys, signed URLs, tokens or cloud identifiers.
- Do not weaken human approval, verification gates, private-network blocking, repository allowlists or the “draft PR only” invariant without an explicit security review.

## Accessibility review

Use native HTML first. Verify keyboard order, visible focus, accessible names, heading structure, error identification, live updates, zoom/reflow and reduced motion. Automated axe results are useful but do not replace manual keyboard and assistive-technology review.

## Commit style

Prefer small, imperative commits such as `fix(scanner): block mixed DNS answers`. Generated lockfiles belong in the same change as their manifest updates. By contributing, you agree that your work is licensed under Apache-2.0.
