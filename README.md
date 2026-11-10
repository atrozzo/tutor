# AI Tutor

A private AI tutor for two secondary-school students. It teaches the program the parent uploads, works by voice or text, answers only questions about the current subject, and ends every topic with a scored quiz.

- Product spec: [docs/SPEC.md](docs/SPEC.md)
- AI architecture (HLD + LLD): [docs/AI-ARCHITECTURE.md](docs/AI-ARCHITECTURE.md)
- Backlog: Trello board [Tutor](https://trello.com/b/Lm5DEG1g/tutor)

## Stack

Next.js 16 (App Router, TypeScript), Tailwind CSS, SQLite via Drizzle ORM (`better-sqlite3`), Vitest. It is packaged as one Docker container that runs on a home machine.

## Run with Docker (home server)

```bash
cp .env.example .env      # then fill in ANTHROPIC_API_KEY when AI features land
docker compose up -d --build
```

The app is served on http://localhost:3000 and restarts automatically (`restart: unless-stopped`).

| Check | Command |
|---|---|
| Health | `curl http://localhost:3000/api/health` returns `{"status":"ok","db":{"ok":true},...}` |
| Logs | `docker compose logs -f` |
| Stop | `docker compose down` (data is kept) |

The database and uploads live on two named volumes, `tutor-db` (mounted at `/data/db`) and `tutor-uploads` (mounted at `/data/uploads`), so they survive restarts and image rebuilds. Running `docker compose down -v` **deletes** them.

Remote access over HTTPS with Tailscale is covered by story S18 (`docs/DEPLOY.md`, coming soon).

## Local development

Requires Node.js 24.

```bash
npm ci
npm run dev               # http://localhost:3000, data stored in ./data
```

| Script | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm test` | Unit tests (Vitest) |
| `npm run typecheck` | Generates Next.js route types, then runs `tsc` |
| `npm run lint` | ESLint |
| `npm run build` | Production build (`.next/standalone`) |
| `npm run db:generate -- --name <change>` | Create a SQL migration after editing `src/db/schema.ts` |

**Database migrations** live in `drizzle/` and are applied automatically when the server starts (`src/instrumentation.ts`), in both dev and Docker.

**npm install scripts:** npm 12 blocks package install scripts unless they are approved in `package.json` → `allowScripts`. `better-sqlite3` is deliberately denied, because its bundled prebuilt binaries are used and no compiler is needed. `esbuild` is allowed for `drizzle-kit`.

## Configuration

All settings are environment variables (see `.env.example`):

| Variable | Default | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | Claude API key (needed once AI features land) |
| `TUTOR_MODEL` | `claude-sonnet-5-5` | Model for tutoring, quizzes, grading |
| `GUARD_MODEL` | `claude-haiku-5-5` | Model for the on-topic check |
| `MONTHLY_COST_CAP_EUR` | `40` | AI calls stop when monthly spend reaches this |
| `PASS_MARK` | `70` | Quiz pass mark (%) |
| `DATA_DIR` | `./data` (Docker: `/data`) | Where the database and uploads are stored |

## Project layout

```
src/
  app/                  # pages and API routes (App Router)
    api/health/route.ts # GET /api/health
  db/                   # Drizzle schema, connection, migrations runner
  lib/                  # env config, health check, shared helpers
  instrumentation.ts    # startup hook: create data dirs + run migrations
drizzle/                # generated SQL migrations
docs/                   # spec and architecture
```
