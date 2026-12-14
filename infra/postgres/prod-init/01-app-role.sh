#!/bin/sh
# Runs once, when the database volume is first created (docker-entrypoint-initdb.d).
# Creates the role the API connects as. It owns the linenflow database, so it can run
# migrations, but it is not a superuser.
set -eu
: "${LINENFLOW_DB_PASSWORD:?set LINENFLOW_DB_PASSWORD}"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v app_password="$LINENFLOW_DB_PASSWORD" <<'SQL'
CREATE ROLE linenflow LOGIN PASSWORD :'app_password';
CREATE DATABASE linenflow OWNER linenflow;
REVOKE ALL ON DATABASE linenflow FROM PUBLIC;
SQL
