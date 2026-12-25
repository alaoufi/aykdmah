#!/usr/bin/env bash
# What the GitHub deploy key may do on the server (AYK-305), and nothing else. The key's line in
# /root/.ssh/authorized_keys forces this script (command="…",restrict: no shell, no forwarding),
# whatever the connection asks for. The request is in SSH_ORIGINAL_COMMAND:
#   status            the live version (/var/www/aykdmh/current/version.json)
#   android-build <commit>  moves to that tested commit (as deploy does) and builds the signed Android
#                     bundle with android/build.sh; the signing key never leaves the server. Prints
#                     "AAB <sha256> <bytes>" (AYK-309).
#   android-aab <sha256>  sends that bundle on standard output, only if its SHA-256 matches, so
#                     GitHub uploads exactly what was built (to Google Play, with its own key).
#   slow-requests <hours>  READ ONLY: deploy/slow-requests.sh for the last 1-72 hours (how long the app
#                     takes to answer, server load), so a slowness report needs no one at the server.
#                     Anything after "?" in a path is removed, so no token reaches GitHub (AYK-318).
#   backup-status     READ ONLY: deploy/backup-status.sh — dates and sizes of the backups really in R2 and on
#                     the server, and the last restore test noted. Lists only (AYK-581).
#   backup-verify     the restore test of the newest R2 backup into a temporary database (deploy/r2-verify.sh).
#   backup-run        starts the nightly backup unit now (aykdmh-backup.service: the scheduled script itself).
#   deploy <commit>   fetch, move the branch forward to exactly that commit (the one GitHub tested),
#                     then deploy/release-app.sh. A commit older than the server's is refused.
# One deploy at a time. Everything is logged to /var/log/aykdmh-ci.log.
set -euo pipefail
REPO_DIR=/opt/aykdmh
LOG=/var/log/aykdmh-ci.log
request="${SSH_ORIGINAL_COMMAND:-}"

AAB=/root/aykdmh-android/project/aykdmh.aab
case "$request" in
  status)
    cat /var/www/aykdmh/current/version.json; echo; exit 0 ;;
  slow-requests\ *)
    hours="${request#slow-requests }"
    [[ "$hours" =~ ^[0-9]{1,2}$ ]] && (( hours >= 1 && hours <= 72 )) || { echo "refused: 'slow-requests' needs 1-72 hours"; exit 2; }
    bash "$REPO_DIR/deploy/slow-requests.sh" "$hours" 2>&1 | sed -E 's/\?[^ ]*//g'
    exit 0 ;;
  backup-status)
    bash "$REPO_DIR/deploy/backup-status.sh" 2>&1
    exit 0 ;;
  backup-verify)
    # The owner: «نعم ممكن بس لا تأثر على البيانات الحالية». deploy/r2-verify.sh: downloads the newest backup from R2
    # to a temporary folder, decrypts it, restores it into a TEMPORARY database (a new name, dropped at the end, at
    # low priority) and checks it. The live database, the site and the backups are not touched; R2 only gets the
    # small note verified/<backup>.json. One at a time. The bucket's name is kept out of the (public) log.
    exec 7> /run/aykdmh-verify.lock
    flock -n 7 || { echo "a restore test is already running"; exit 3; }
    bucket="$(sed -n 's/^R2_BUCKET=//p' /etc/aykdmh/r2.env 2>/dev/null)"
    set +e
    bash "$REPO_DIR/deploy/r2-verify.sh" 2>&1 | sed -e "s/${bucket:-__none__}/<bucket>/g" | tee -a "$LOG"
    code="${PIPESTATUS[0]}"
    echo "== $(date -u +%FT%TZ) backup-verify exit $code" | tee -a "$LOG"
    exit "$code" ;;
  backup-run)
    # The owner: «ارفع النسخ الاحتياطية كما هو مجدول على R2». Starts the same unit as the nightly timer (the same
    # script, encrypted and uploaded to R2 as every night), and returns at once; «backup-status» shows the result.
    systemctl start --no-block aykdmh-backup.service && echo "the nightly backup unit was started ($(date -u +%FT%TZ)); read «backup-status» in a few minutes"
    exit 0 ;;
  android-aab\ *)
    want="${request#android-aab }"
    [[ "$want" =~ ^[0-9a-f]{64}$ ]] || { echo "refused: 'android-aab' needs the bundle's SHA-256" >&2; exit 2; }
    [[ -f "$AAB" ]] || { echo "no bundle built" >&2; exit 4; }
    [[ "$(sha256sum "$AAB" | cut -d' ' -f1)" == "$want" ]] || { echo "the bundle changed since it was built" >&2; exit 4; }
    exec cat "$AAB" ;;
  android-build\ *)
    commit="${request#android-build }"; action=android
    [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "refused: 'android-build' needs a full 40-character commit id"; exit 2; } ;;
  deploy\ *)
    commit="${request#deploy }"; action=deploy
    [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "refused: 'deploy' needs a full 40-character commit id"; exit 2; } ;;
  *)
    echo "refused: this key may only run 'status', 'backup-status', 'backup-verify', 'backup-run', 'slow-requests <hours>', 'deploy <commit>', 'android-build <commit>' or 'android-aab <sha256>'"; exit 2 ;;
esac

exec 8> /run/aykdmh-ci.lock
flock -n 8 || { echo "another deploy is running; try again when it ends"; exit 3; }

set +e
{
  set -e
  echo "== $(date -u +%FT%TZ) $action $commit (from GitHub)"
  cd "$REPO_DIR"
  # Move forward to exactly the tested commit, not to whatever was pushed after it (AYK-305: a
  # push during the checks made the server newer than the tested commit and stopped the deploy).
  git fetch -q origin
  git cat-file -e "$commit^{commit}" 2>/dev/null || { echo "not deploying: $commit is not on GitHub's branch"; exit 4; }
  branch="$(git rev-parse --abbrev-ref HEAD)"
  git merge-base --is-ancestor "$commit" "origin/$branch" || { echo "not deploying: $commit is not on $branch"; exit 4; }
  if git merge-base --is-ancestor HEAD "$commit"; then
    git merge --ff-only -q "$commit"
  fi
  head="$(git rev-parse HEAD)"
  if [[ "$head" != "$commit" ]]; then
    echo "not deploying: the server is already at a newer commit ($head) than the one GitHub asked for ($commit)"
    exit 4
  fi
  if [[ "$action" == android ]]; then
    rm -f "$AAB"
    bash android/build.sh
    echo "AAB $(sha256sum "$AAB" | cut -d' ' -f1) $(stat -c %s "$AAB")"
  else
    bash deploy/release-app.sh
  fi
} 2>&1 | tee -a "$LOG"
status="${PIPESTATUS[0]}"
echo "== $(date -u +%FT%TZ) exit $status" >> "$LOG"
exit "$status"
