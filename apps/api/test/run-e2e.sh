#!/bin/sh
# Isolated e2e run: its own Postgres schema and Redis db, so parallel runs never see each other's rows or jobs.
# Usage (from apps/api): sh test/run-e2e.sh <schema> <redis-db> [jest args, e.g. test/oauth.e2e-spec.ts]
set -e
S=$1; R=$2; shift 2
exec npx dotenv -e ../../.env -v "DATABASE_URL=postgresql://careeros:careeros@localhost:5433/careeros_test?schema=$S" -v "REDIS_URL=redis://localhost:6380/$R" -v AGENT_SCHEDULER=off -- \
  sh -c "prisma migrate deploy >/dev/null && node test/flush-redis.js && jest --config test/jest-e2e.config.js --runInBand $*"
