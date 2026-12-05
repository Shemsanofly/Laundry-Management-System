# Backup and restore

LinenFlow's state lives in two places:

| Data                                    | Where (docker-compose.prod.yml)       | Back up with                   |
| --------------------------------------- | ------------------------------------- | ------------------------------ |
| Database (all business data)            | `mysql-data` volume                   | `mysqldump` (below)            |
| Uploaded files (logos, later documents) | `uploads` volume                      | volume archive (below)         |
| `ENCRYPTION_KEY` and other secrets      | your secret store / `.env.production` | stored separately and securely |

Without the matching `ENCRYPTION_KEY`, restored two-step verification secrets cannot be decrypted:
affected users must have two-step verification reset by support. Keep the key in a different
place from the backups.

## Backups

Run from the directory that holds `docker-compose.prod.yml`. The examples write to `./backups`;
copy the results off the host (another region or provider) and encrypt them at rest.

### Database (consistent, online)

```bash
mkdir -p backups && docker compose -f docker-compose.prod.yml --env-file .env.production exec -T mysql sh -c 'exec mysqldump -u root -p"$MYSQL_ROOT_PASSWORD" --single-transaction --routines --triggers --set-gtid-purged=OFF linenflow' | gzip > "backups/linenflow-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
```

`--single-transaction` gives a consistent snapshot of InnoDB tables without locking writes.

### Uploaded files

```bash
docker run --rm -v linenflow_uploads:/data:ro -v "$PWD/backups":/backup alpine tar czf "/backup/uploads-$(date -u +%Y%m%dT%H%M%SZ).tar.gz" -C /data .
```

### Schedule and retention (recommendation)

- Database: every night, plus before every deployment. Keep 14 daily, 8 weekly and 12 monthly.
- Uploads: every night (incremental tools such as restic work well).
- Every month, restore the latest backup into a scratch environment and sign in to it. A backup
  is only proven by a successful restore.

## Restore

1. Stop the API so nothing writes during the restore:

   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.production stop api
   ```

2. Restore the database. This replaces the current data:

   ```bash
   gunzip -c backups/linenflow-YYYYMMDDTHHMMSSZ.sql.gz | docker compose -f docker-compose.prod.yml --env-file .env.production exec -T mysql sh -c 'exec mysql -u root -p"$MYSQL_ROOT_PASSWORD" linenflow'
   ```

3. Restore uploaded files:

   ```bash
   docker run --rm -v linenflow_uploads:/data -v "$PWD/backups":/backup alpine sh -c 'rm -rf /data/* && tar xzf /backup/uploads-YYYYMMDDTHHMMSSZ.tar.gz -C /data'
   ```

4. Start the API. It applies any migrations newer than the backup before serving traffic:

   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.production start api
   ```

5. Check `GET /api/v1/health/ready`, sign in, and look at the audit log for the most recent
   entries to confirm the restore point.

## Point-in-time recovery

Nightly dumps can lose up to a day of work. For a smaller recovery point, enable MySQL binary
logging (`--log-bin`, `--binlog-expire-logs-seconds`) and archive the binlogs. Then replay them
with `mysqlbinlog` on top of the last dump, or use a managed MySQL service with point-in-time
recovery.
