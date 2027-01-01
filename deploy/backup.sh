#!/bin/bash
# A backup of everything that is not in the repository, into a folder named by the day. The newest 14 are kept.
#
#   deploy/backup.sh <folder for the backups> [<folder of the docker-compose.yml, if not the main one>]
#
# Made to be run by cron (README.md, "Back up"). Each folder is whole by itself, but clips and a model that
# have not changed take no room again: they are the same files on the disk (hard links).
set -euo pipefail
umask 077  # there are names, addresses and the secrets of .env in it

KEEP=14
code=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$1"
to=$(cd "$1" && pwd)
cd "${2:-$code}"

days() { find "$to" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??' | sort; }

# Under another name until it is whole, so that half a backup neither passes for one nor pushes an old one out.
new="$to/unfinished"
rm -rf "$new"
trap 'if [ -d "$new" ]; then rm -rf "$new"; echo "$(date "+%F %T") NO backup was made."; fi' EXIT
mkdir "$new"

last=$(days | tail -n 1)
copy() { if [ -e "$1" ]; then rsync -rt ${last:+--link-dest="$last"} "$1" "$new/"; fi; }

cp .env "$new/"
copy "$code/server/models/signs.onnx"
# Before the database: a clip of an account that is not in the backup would belong to whoever gets its number.
if [ -d data/clips ]; then copy data/clips; else copy "$code/server/data/clips"; fi  # the first: deploy/site
docker compose exec -T postgres pg_dump -U asigner asigner | gzip > "$new/backup.sql.gz"

day="$to/$(date +%F)"
rm -rf "$day"
mv "$new" "$day"
days | head -n -$KEEP | while read -r old; do rm -rf "$old"; done

# For python -m app.status, which cannot see this folder.
docker compose exec -T postgres psql -qU asigner -c "COMMENT ON DATABASE asigner IS 'Last backup: $(date -u +%FT%TZ)'" asigner
echo "$(date '+%F %T') Backup made: $day, $(du -sh "$day" | cut -f 1)"
