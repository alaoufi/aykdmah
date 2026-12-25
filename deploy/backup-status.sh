#!/usr/bin/env bash
# READ ONLY (AYK-581, the owner: «يبقى المعلّق إثبات رفع آخر نسخة فعليًا بتاريخها»): the dates and sizes of the
# encrypted backups that are really in R2, the last successful restore test noted there, and the newest local
# sets. Lists only: downloads nothing, changes nothing, prints no key, no bucket name and no address.
set -uo pipefail
ENV=/etc/aykdmh/r2.env
echo "now (UTC): $(date -u +%F\ %T)"
echo "== local daily sets (/root/backups/daily), newest 5 =="
ls -1dt /root/backups/daily/*/ 2>/dev/null | head -5 | while read -r dir; do
  printf '   %s  %s\n' "$(basename "$dir")" "$(du -sh "$dir" 2>/dev/null | cut -f1)"
done
echo "== nightly timer (aykdmh-backup.timer, 00:30 UTC) =="
echo "   timer: $(systemctl is-active aykdmh-backup.timer 2>/dev/null || true) / $(systemctl is-enabled aykdmh-backup.timer 2>/dev/null || true)"
echo "   next:  $(systemctl show aykdmh-backup.timer -p NextElapseUSecRealtime --value 2>/dev/null || true)"
echo "   last run of the service: $(systemctl show aykdmh-backup.service -p ExecMainExitTimestamp --value 2>/dev/null || true) (result: $(systemctl show aykdmh-backup.service -p Result --value 2>/dev/null || true))"
echo "== last upload lines of the backup log =="
grep -aE "uploaded to R2|R2 UPLOAD FAILED|R2 rotation|R2 is not configured" /var/log/aykdmh-backup.log 2>/dev/null | tail -6 | sed -E 's/^/   /; s#(daily/)[^ ]*#\1…#' || true
echo "   encryption key present: $([[ -s /etc/aykdmh/backup-encryption.key ]] && echo yes || echo NO)"
[[ -s "$ENV" ]] || { echo "== R2: not configured on this server (no r2.env) =="; exit 0; }
BUCKET="$(sed -n 's/^R2_BUCKET=//p' "$ENV")"
rc() { docker run --rm --network host --env-file "$ENV" rclone/rclone:1.68.2 --bind 0.0.0.0 -q "$@"; }
echo "== encrypted backups in R2 (daily/), newest 7: upload date, time, size =="
list="$(rc lsl "r2:$BUCKET/daily/" 2>/dev/null | sort -k2,3)"
if [[ -z "$list" ]]; then echo "   none found (or R2 could not be read)"; else
  echo "$list" | tail -7 | awk '{printf "   %s %s UTC  %8.1f MB  %s\n", $2, substr($3,1,8), $1/1048576, $4}'
  echo "   total in R2: $(echo "$list" | wc -l) backups"
  # For the daily automatic check (maintenance.yml): how old the newest upload is, in whole hours.
  newest_at="$(echo "$list" | tail -1 | awk '{print $2" "substr($3,1,8)}')"
  newest_epoch="$(date -u -d "$newest_at" +%s 2>/dev/null || echo 0)"
  (( newest_epoch > 0 )) && echo "R2_NEWEST_AGE_HOURS=$(( ( $(date -u +%s) - newest_epoch ) / 3600 ))"
  echo "R2_NEWEST_BYTES=$(echo "$list" | tail -1 | awk '{print $1}')"
fi
echo "== restore tests noted in R2 (verified/), newest 3 =="
notes="$(rc lsl "r2:$BUCKET/verified/" 2>/dev/null | sort -k2,3 | tail -3)"
[[ -n "$notes" ]] && echo "$notes" | awk '{printf "   %s %s UTC  %s\n", $2, substr($3,1,8), $4}' || echo "   none yet (deploy/r2-verify.sh has not completed a restore test)"
