<div align="center">

# Aspiro

**Personal finance for Asian markets, self-hosted.**
Spending, investments, goals, loans and net worth in one place, with a LINE bot for
recording expenses and splitting group bills from chat.

[![CI](https://github.com/sc0210/Aspiro/actions/workflows/ci.yml/badge.svg)](https://github.com/sc0210/Aspiro/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
![Next.js 16](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![FastAPI](https://img.shields.io/badge/FastAPI-async-009688?logo=fastapi&logoColor=white)
![PostgreSQL 15](https://img.shields.io/badge/PostgreSQL-15-4169E1?logo=postgresql&logoColor=white)

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/demo-dark.gif"><img src="docs/images/demo.gif" alt="A tour of Aspiro in demo mode: dashboard, transactions, portfolio, rebalancing, goals and Month in Review" width="100%"></picture>

<sub>Demo mode, on fixture data with no account. Every page, light and dark:
<a href="docs/images/screenshots/README.md">screenshots</a>.</sub>

</div>

## Features

| | |
|---|---|
| **Net worth** | Every wallet minus debt, with trends, allocation, emergency runway and a focused phone layout |
| **Transactions** | Categories, filters, Life ↔ Emergency transfers, CSV import and export, receipt and e-invoice scanning with local OCR |
| **Portfolio** | Stocks, ETFs and crypto with live and historical prices, per-lot IRR, time-weighted return, dividends and rebalancing |
| **Goals** | Savings goals funded from Life cash or invested lots, a monthly plan, milestones, streaks and badges |
| **Money with friends** | Shared goals, split bills and settle-up, peer loans; bills can also be split and settled from a LINE group |
| **Loans** | Balances that follow every repayment, interest-only payments included |
| **Planning** | Buy-vs-rent housing simulator and a borrow-to-invest lifecycle tracker |
| **Month in Review** | Each month as a story: what you kept, cash flow against last month, what moved |
| **Made for the region** | TWD first, Taiwan brokerage fees and market data, English and 繁體中文 |

Money lives in three wallets, so nothing is counted twice: **Life** (day-to-day cash),
**Emergency** (the emergency fund) and **Portfolio** (holdings, never cash). Buying debits Life
and selling credits it back; see [docs/FINANCIAL_TERMINOLOGY.md](docs/FINANCIAL_TERMINOLOGY.md).

## Self-host

No hosted service and no published images: clone it and build your own on any 64-bit Linux or
macOS host (a Raspberry Pi 4/5 works). Outside access goes through a Cloudflare Tunnel or
Tailscale, so no router port is opened.

```bash
git clone https://github.com/sc0210/Aspiro.git /opt/aspiro && cd /opt/aspiro
scripts/aspiro setup            # hostname, Google OAuth client, tunnel or Tailscale key
scripts/aspiro update --init    # first install: build, initialise the database, start
scripts/aspiro admin grant you@example.com   # after registering in the app
```

`scripts/aspiro update` later backs up the database, pulls, rebuilds, migrates and waits for the
health checks. If a step fails it puts the previous checkout and images back, but a migration that
already ran stays applied: it prints the commands to restore the backup, which you run by hand.
[docs/SELF_HOSTING.md](docs/SELF_HOSTING.md) covers tunnels, Google sign-in, scheduled updates,
backups and a security checklist.

## Develop

Needs Docker, Node 26 and Python 3.14.

```bash
cp .env.sample .env && cp backend/.env.sample backend/.env && cp frontend/.env.sample frontend/.env.local
./scripts/start-local.sh        # frontend :3000 · API :8000 (reference at /docs) · pgAdmin :5050
```

Set a `demo-mode=true` cookie on `localhost:3000` to look around without signing in. The checks
CI runs are listed in [CONTRIBUTING.md](CONTRIBUTING.md); the day-to-day workflow and its traps
are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

**Stack:** Next.js 16 · React 19 · TypeScript · Tailwind · TanStack Query · NextAuth ·
FastAPI · SQLAlchemy 2 (async) · Pydantic v2 · Alembic · PostgreSQL 15 · Docker Compose · Caddy.

## Documentation

| If you want to… | Read |
|---|---|
| See every page and what it does | [docs/PRODUCT_OVERVIEW.md](docs/PRODUCT_OVERVIEW.md) |
| Understand how it is built | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Change anything that touches money | [docs/FINANCIAL_TERMINOLOGY.md](docs/FINANCIAL_TERMINOLOGY.md) |
| Write UI, tests, or security-sensitive code | [UI_CONVENTIONS](docs/UI_CONVENTIONS.md) · [TESTING](docs/TESTING.md) · [SECURITY](docs/SECURITY.md) |

Full index: [docs/README.md](docs/README.md).

## Contributing

Issues and pull requests are welcome; for anything bigger than a fix, open an issue first.
Report security problems privately through
[GitHub's advisory form](https://github.com/sc0210/Aspiro/security/advisories/new) (see
[SECURITY.md](SECURITY.md)). Licensed under [Apache 2.0](LICENSE).
