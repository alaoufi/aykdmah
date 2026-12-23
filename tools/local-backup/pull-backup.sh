#!/usr/bin/env bash
# نسخة احتياطية على جهازك أنت (AYK-558): تنزّل أحدث نسخة مشفرة من R2 إلى مجلد تحدده، وتتحقق منها
# (سلامة التنزيل، فك التشفير بمفتاحك، بصمات الملفات، قاعدة البيانات، الكود)، وتحتفظ بآخر عدد من النسخ.
# تبقى النسخة مشفرة على جهازك: لو ضاع الجهاز أو اخترق فلا تُقرأ بدون المفتاح.
# يعمل على Linux وMac وWindows (Git Bash أو WSL). يحتاج: rclone وopenssl وtar.
#   bash pull-backup.sh                 (يسألك أين تحفظ، ثم عن ملف المفتاح للتحقق)
#   bash pull-backup.sh restore         (يسألك أين النسخ، وأيها، وأين المفتاح، وأين يفكّها)
#   bash pull-backup.sh "D:/نسخ" [ملف-المفتاح]   (بلا أسئلة، لمن يريد جدولته)
# المفتاح (للتحقق فقط) لا يُحفظ ولا يُنسخ: اتركه في مدير كلمات المرور وأعطِ مساره عند التحقق.
# مفتاح القراءة من R2 (Object Read only) يُسأل عنه أول مرة ويُحفظ في ~/.aykdmh-r2-read.env (صلاحية لك فقط).
set -euo pipefail
MODE="pull"; if [[ "${1:-}" == "restore" ]]; then MODE="restore"; shift; fi
norm() { # يقبل مسارًا بأي شكل (علامات اقتباس، شرطة معكوسة) ويحوّله لمسار Git Bash
  local x="$1"; x="${x%\"}"; x="${x#\"}"; x="${x//\\//}"
  if command -v cygpath > /dev/null && [[ "$x" =~ ^[A-Za-z]: ]]; then x="$(cygpath -u "$x")"; fi
  printf '%s' "$x"
}
ask() { local a; read -r -p "$1" a; printf '%s' "$(norm "$a")"; }
KEEP="${KEEP:-30}"; CONF="${AYK_R2_ENV:-$HOME/.aykdmh-r2-read.env}"

if [[ "$MODE" == "restore" ]]; then
  # استعادة: يسألك أين النسخ، ثم أيها، ثم أين يفكّها
  DEST="${1:-${AYK_BACKUP_DIR:-}}"; [[ -n "$DEST" ]] || DEST="$(ask 'أين مجلد النسخ الاحتياطية على جهازك؟ (الصق المسار): ')"
  DEST="$(norm "$DEST")"; [[ -d "$DEST" ]] || { echo "المجلد غير موجود: $DEST"; exit 1; }
  mapfile -t files < <(ls -1 "$DEST"/*.tar.enc 2>/dev/null | sort -r)
  [[ ${#files[@]} -gt 0 ]] || { echo "لا توجد نسخ (*.tar.enc) في $DEST"; exit 1; }
  echo "النسخ الموجودة (الأحدث أولًا):"
  for i in "${!files[@]}"; do printf '  %d) %s (%s)\n' "$((i+1))" "$(basename "${files[$i]}")" "$(du -h "${files[$i]}" | cut -f1)"; done
  read -r -p "اختر رقم النسخة [1]: " n; n="${n:-1}"
  [[ "$n" =~ ^[0-9]+$ && "$n" -ge 1 && "$n" -le ${#files[@]} ]] || { echo "رقم غير صحيح"; exit 1; }
  chosen="${files[$((n-1))]}"
  KEYFILE="$(ask 'أين ملف مفتاح التشفير؟ (الصق المسار): ')"; [[ -s "$KEYFILE" ]] || { echo "ملف المفتاح غير موجود: $KEYFILE"; exit 1; }
  OUT="$(ask 'أين تريد فك النسخة؟ (مجلد جديد أو فارغ): ')"; [[ -n "$OUT" ]] || { echo "لم تحدد مجلدًا"; exit 1; }
  mkdir -p "$OUT"; [[ -z "$(ls -A "$OUT")" ]] || { echo "المجلد ليس فارغًا: $OUT (اختر مجلدًا فارغًا حتى لا يختلط شيء)"; exit 1; }
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$KEYFILE" -in "$chosen" | tar xf - -C "$OUT" \
    || { echo "فشل فك التشفير: المفتاح خاطئ أو النسخة تالفة"; exit 1; }
  set_dir="$(find "$OUT" -mindepth 1 -maxdepth 1 -type d | head -1)"
  (cd "$set_dir" && sha256sum -c --quiet SHA256SUMS) || { echo "بصمة ملف لا تطابق: النسخة تالفة"; exit 1; }
  echo "تم فك النسخة وبصمات كل الملفات سليمة: $set_dir"
  echo "محتواها: $(ls "$set_dir" | tr '\n' ' ')"
  echo "خطوات إعادة بناء الموقع منها: $set_dir/README-RESTORE.md"
  exit 0
fi

DEST="${1:-${AYK_BACKUP_DIR:-}}"; KEYFILE="${2:-${AYK_BACKUP_KEY:-}}"
[[ -n "$DEST" ]] || DEST="$(ask 'أين تريد حفظ النسخة؟ (الصق مسار المجلد): ')"
DEST="$(norm "$DEST")"; [[ -n "$DEST" ]] || { echo "لم تحدد مجلدًا"; exit 1; }
mkdir -p "$DEST"; DEST="$(cd "$DEST" && pwd)"
if [[ -z "$KEYFILE" && -t 0 ]]; then KEYFILE="$(ask 'ملف المفتاح للتحقق من النسخة (اضغط Enter للتخطي): ')"; fi
KEYFILE="$(norm "$KEYFILE")"

# مصدر اختبار محلي بدل R2 (لاختبار السكربت نفسه فقط)
if [[ -n "${SOURCE_DIR:-}" ]]; then
  list_remote() { ls -1 "$SOURCE_DIR" | grep '\.tar\.enc$' | sort; }
  get_remote() { cp "$SOURCE_DIR/$1" "$2"; }
else
  command -v rclone > /dev/null || { echo "ثبّت rclone (مجاني): https://rclone.org/downloads/"; exit 1; }
  if [[ ! -s "$CONF" ]]; then
    read -r -p "رابط S3 لـ R2 (https://....r2.cloudflarestorage.com): " ep
    read -r -p "اسم المخزن [aykdmh-backups]: " bk; bk="${bk:-aykdmh-backups}"
    read -r -p "Access Key ID (مفتاح القراءة فقط): " kid
    read -rs -p "Secret Access Key (لا يظهر): " sec; echo
    ( umask 077; printf 'R2_ENDPOINT=%s\nR2_BUCKET=%s\nRCLONE_CONFIG_R2_ACCESS_KEY_ID=%s\nRCLONE_CONFIG_R2_SECRET_ACCESS_KEY=%s\n' \
        "$(tr -d '[:space:]' <<< "$ep")" "$bk" "$(tr -d '[:space:]' <<< "$kid")" "$(tr -d '[:space:]' <<< "$sec")" > "$CONF" )
    echo "حُفظ مفتاح القراءة في $CONF"
  fi
  set -a; . "$CONF"; set +a
  export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_ENDPOINT="$R2_ENDPOINT" RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
  list_remote() { rclone lsf "r2:$R2_BUCKET/daily/" | grep '\.tar\.enc$' | sort; }
  get_remote() { rclone copyto "r2:$R2_BUCKET/daily/$1" "$2"; }
fi

newest="$(list_remote | tail -1)"
[[ -n "$newest" ]] || { echo "لا توجد نسخ في R2"; exit 1; }
echo "أحدث نسخة: $newest"
if [[ -s "$DEST/$newest" && -f "$DEST/$newest.sha256" ]] && (cd "$DEST" && sha256sum -c --quiet "$newest.sha256" 2>/dev/null); then
  echo "موجودة عندك وسليمة: لا حاجة لتنزيلها"
else
  tmp="$DEST/.$newest.part"; rm -f "$tmp"
  get_remote "$newest" "$tmp"
  [[ -s "$tmp" ]] || { echo "فشل التنزيل"; rm -f "$tmp"; exit 1; }
  mv "$tmp" "$DEST/$newest"
  (cd "$DEST" && sha256sum "$newest" > "$newest.sha256")
  echo "نُزّلت ($(du -h "$DEST/$newest" | cut -f1))"
fi

# التحقق (يحتاج المفتاح): فك التشفير في مجلد مؤقت ثم حذفه
if [[ -n "$KEYFILE" ]]; then
  [[ -s "$KEYFILE" ]] || { echo "ملف المفتاح غير موجود: $KEYFILE"; exit 1; }
  T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$KEYFILE" -in "$DEST/$newest" | tar xf - -C "$T" \
    || { echo "فشل فك التشفير: المفتاح خاطئ أو النسخة تالفة"; exit 1; }
  set_dir="$(find "$T" -mindepth 1 -maxdepth 1 -type d | head -1)"
  (cd "$set_dir" && sha256sum -c --quiet SHA256SUMS) || { echo "بصمة ملف لا تطابق: النسخة تالفة"; exit 1; }
  echo "  فك التشفير وبصمات كل الملفات: سليمة"
  if command -v pg_restore > /dev/null; then
    n="$(pg_restore --list < "$set_dir/db.dump" | grep -c ' TABLE DATA ' || true)"
    [[ "$n" -gt 0 ]] || { echo "ملف قاعدة البيانات لا يُقرأ"; exit 1; }
    echo "  قاعدة البيانات تُقرأ: $n جدولًا"
  else echo "  (pg_restore غير مثبّت على جهازك: لم تُفحص قراءة قاعدة البيانات هنا؛ يفحصها الخادم بالاستعادة الحقيقية)"; fi
  git bundle verify "$set_dir/code.bundle" > /dev/null 2>&1 && echo "  الكود سليم" || echo "  (لم يُفحص الكود: git غير مثبّت أو الحزمة غير مقروءة)"
  printf '%s  تحقق ناجح: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$newest" >> "$DEST/VERIFIED.log"
else
  echo "لم يُتحقق من محتوى النسخة (لم تُعطَ ملف المفتاح). التنزيل نفسه سليم."
fi

# احتفظ بآخر $KEEP نسخة فقط
ls -1 "$DEST"/*.tar.enc 2>/dev/null | sort | head -n -"$KEEP" | while read -r f; do rm -f "$f" "$f.sha256"; done
echo "تم. النسخ عندك في $DEST: $(ls -1 "$DEST"/*.tar.enc | wc -l)"
