# Contributing to Recall AI

Thank you for contributing to Recall AI! We welcome pull requests that improve visual search precision, database and authentication security, offline/native synchronization, and Apple-grade fluid motion.

## Code of Conduct
Please be respectful, constructive, and inclusive across all issues, discussions, and pull requests.

## Development Workflow

1. **Fork & Branch**: Create a focused branch from `main` or `master`:
   ```bash
   git checkout -b feature/your-feature-name
   ```
2. **Install Dependencies**:
   ```bash
   npm install
   ```
3. **Run Local Environment**:
   ```bash
   npm run dev
   ```
4. **Quality & Security Checks**:
   - Lint: `npm run lint`
   - Tests: `npm test && npx tsx server/tests/auth.test.ts && npx tsx server/tests/security.test.ts`
   - Full build: `npm run build`
5. **Commit Message Format**: Follow Conventional Commits:
   - `feat(motion): add shared spring pill animation`
   - `fix(security): enforce server-side payment pricing`
   - `perf(ocr): optimize background indexing queue`

## Pull Request Guidelines
- Summarize the problem and solution clearly.
- Avoid committing `.env` files, API secrets, or local SQLite database files.
- Ensure TypeScript compilation, tests, and production bundle checks pass.

