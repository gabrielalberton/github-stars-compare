# Repository Guidelines

## Project Structure & Module Organization
- src: Application code (e.g., `src/index.ts`, `src/components/`).
- tests: Unit/integration tests (e.g., `tests/user.test.ts`).
- assets: Static files (icons, images, styles).
- dist: Build output (never edit by hand).
- scripts: Local automation (build/test helpers).

Example layout:
```
src/
  index.ts
  modules/
tests/
  index.test.ts
assets/
dist/
```

## Build, Test, and Development Commands
- npm install: Install dependencies.
- npm run dev: Start local development (watch/reload if supported).
- npm run build: Produce optimized output in `dist/`.
- npm test: Run test suite once.
- npm run test:watch: Re-run tests on change (if defined).
- npm run lint / npm run format: Check and auto-format code.

If using pnpm or yarn, substitute the respective CLI (e.g., `pnpm build`).

## Coding Style & Naming Conventions
- Indentation: 2 spaces; max line length 100–120 chars.
- Naming: `camelCase` variables/functions, `PascalCase` components/classes, `kebab-case` file names, `UPPER_SNAKE_CASE` env vars.
- Imports: Absolute or aliased paths preferred over deep relatives.
- Lint/Format: ESLint + Prettier. Run `npm run lint` and `npm run format` before pushing.

## Testing Guidelines
- Framework: Jest or Vitest.
- Test files: Co-locate in `tests/` or `*.test.(js|ts)` near sources.
- Coverage: Aim for ≥80% lines/branches for new/changed code.
- Include edge cases; mock network/IO; keep tests deterministic.

## Commit & Pull Request Guidelines
- Conventional Commits: `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`, `perf:`, `build:`, `ci:`.
- Messages: Imperative, concise subject; optional body explains why + impact.
- Branches: `feature/<scope>`, `fix/<issue-id>`.
- PRs: Clear description, linked issues (e.g., `Closes #123`), screenshots/GIFs for UI, steps to verify, and checklist (tests passing, lint clean, docs updated).

## Security & Configuration Tips
- Never commit secrets; use `.env.local` and add `.env*` to `.gitignore`.
- Review dependencies regularly; run `npm audit` and address highs/criticals.
- Limit build artifacts and personal files via `.gitignore`.
