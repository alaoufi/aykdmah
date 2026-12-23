#!/usr/bin/env node
// Code quality report for any JavaScript project (AYK-553). Read-only: it never edits a file and, without --strict, always exits 0.
//   node quality-report.mjs [projectDir] [--out report.md] [--strict]
// It runs the project's own ESLint, jscpd, knip and npm audit when they are installed (never downloads anything) and says which were skipped.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = name => args.includes(name);
const valueOf = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const root = path.resolve(args.find(a => !a.startsWith('--') && a !== valueOf('--out')) || '.');
const strict = flag('--strict');
const notes = [];
const lines = [];
const out = (text = '') => lines.push(text);

const bin = name => {
  const local = path.join(root, 'node_modules', '.bin', name);
  return fs.existsSync(local) ? local : null;
};
function run(command, commandArgs, { cwd = root, limit = 300 } = {}) {
  const result = spawnSync(command, commandArgs, { cwd, encoding: 'utf8', maxBuffer: limit * 1024 * 1024, timeout: 10 * 60 * 1000 });
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '' };
}
const parse = (text, label) => {
  try { return JSON.parse(text); } catch { notes.push(`تعذّر قراءة مخرجات ${label}.`); return null; }
};
const top = (map, count) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, count);
const rel = file => path.relative(root, file) || file;

// 1. File sizes (no tool needed)
const SKIP = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', 'compat-assets', 'locales', '.out', 'android', 'docs']);
function walk(dir, found = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name) || entry.name.startsWith('export-')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, found);
    else if (/\.(js|jsx|mjs|cjs|ts|tsx)$/.test(entry.name) && !/\.min\./.test(entry.name)) found.push(full);
  }
  return found;
}
const sources = walk(root).map(file => ({ file: rel(file), lines: fs.readFileSync(file, 'utf8').split('\n').length }));
const large = sources.filter(s => s.lines > 700).sort((a, b) => b.lines - a.lines);

// 2. ESLint
let eslintErrors = 0;
const eslintBin = bin('eslint');
const hasConfig = ['eslint.config.mjs', 'eslint.config.js', 'eslint.config.cjs'].some(name => fs.existsSync(path.join(root, name)));
const eslint = { errors: 0, warnings: 0, rules: new Map(), files: new Map(), skipped: '' };
if (!eslintBin) eslint.skipped = 'ESLint غير مثبّت في المشروع';
else if (!hasConfig) eslint.skipped = 'لا يوجد eslint.config.mjs في المشروع';
else {
  const result = run(eslintBin, ['.', '--format', 'json', '--no-warn-ignored']);
  const data = parse(result.stdout, 'ESLint');
  if (data) {
    for (const file of data) {
      eslint.errors += file.errorCount; eslint.warnings += file.warningCount;
      if (file.errorCount + file.warningCount) eslint.files.set(rel(file.filePath), file.errorCount * 5 + file.warningCount);
      for (const message of file.messages) {
        const rule = message.ruleId || (message.fatal ? 'parse-error' : 'directive');
        eslint.rules.set(rule, (eslint.rules.get(rule) || 0) + 1);
      }
    }
    eslintErrors = eslint.errors;
  } else eslint.skipped = 'فشل تشغيل ESLint';
}

// 3. jscpd (duplicated code)
const dup = { percentage: null, clones: [], count: 0, skipped: '' };
const jscpdBin = bin('jscpd');
if (!jscpdBin) dup.skipped = 'jscpd غير مثبّت في المشروع';
else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jscpd-'));
  const config = fs.existsSync(path.join(root, '.jscpd.json')) ? ['--config', '.jscpd.json'] : [];
  run(jscpdBin, [...config, '--reporters', 'json', '--output', dir, '--silent', '.']);
  const file = path.join(dir, 'jscpd-report.json');
  const data = fs.existsSync(file) ? parse(fs.readFileSync(file, 'utf8'), 'jscpd') : null;
  if (data) {
    dup.percentage = data.statistics?.total?.percentage ?? null;
    dup.count = (data.duplicates || []).length;
    dup.clones = (data.duplicates || []).sort((a, b) => b.lines - a.lines).slice(0, 8)
      .map(d => `${d.firstFile?.name}:${d.firstFile?.startLoc?.line} ↔ ${d.secondFile?.name}:${d.secondFile?.startLoc?.line} (${d.lines} سطرًا)`);
  } else dup.skipped = 'لم يُنتج jscpd تقريرًا';
  fs.rmSync(dir, { recursive: true, force: true });
}

// 4. knip (unused files and dependencies)
const unused = { files: [], dependencies: new Set(), exports: 0, skipped: '' };
const knipBin = bin('knip');
if (!knipBin) unused.skipped = 'knip غير مثبّت في المشروع';
else {
  const result = run(knipBin, ['--reporter', 'json', '--no-progress']);
  const data = parse(result.stdout || '{}', 'knip');
  if (data) {
    unused.files = data.files || [];
    for (const issue of data.issues || []) {
      for (const key of ['dependencies', 'devDependencies', 'unlisted', 'unresolved']) for (const item of issue[key] || []) unused.dependencies.add(`${key}: ${item.name}`);
      unused.exports += (issue.exports || []).length;
    }
  } else unused.skipped = 'فشل تشغيل knip';
}

// 5. npm audit (production dependencies only)
const audit = [];
for (const dir of ['.', 'server', 'client']) {
  const cwd = path.join(root, dir);
  if (!fs.existsSync(path.join(cwd, 'package-lock.json'))) continue;
  const data = parse(run('npm', ['audit', '--omit=dev', '--json'], { cwd }).stdout || '{}', `npm audit (${dir})`);
  const v = data?.metadata?.vulnerabilities;
  if (v) audit.push({ dir, ...v });
}

// Report
out(`# تقرير جودة الكود`);
out(`المشروع: \`${path.basename(root)}\` — ${new Date().toISOString().slice(0, 10)} — ${sources.length} ملف مصدر.`);
out();
out('## الخلاصة');
out(`| الفحص | النتيجة |\n|---|---|`);
out(`| ESLint | ${eslint.skipped ? `تخطّى: ${eslint.skipped}` : `${eslint.errors} أخطاء، ${eslint.warnings} تحذيرًا`} |`);
out(`| الكود المكرر (jscpd) | ${dup.skipped ? `تخطّى: ${dup.skipped}` : `${Number(dup.percentage).toFixed(2)}% في ${dup.count} موضعًا`} |`);
out(`| ملفات وتبعيات غير مستعملة (knip) | ${unused.skipped ? `تخطّى: ${unused.skipped}` : `${unused.files.length} ملفًا، ${unused.dependencies.size} تبعية، ${unused.exports} تصديرًا`} |`);
out(`| ثغرات التبعيات (الإنتاج) | ${audit.length ? audit.map(a => `${a.dir}: حرجة ${a.critical}، عالية ${a.high}، متوسطة ${a.moderate}`).join('؛ ') : 'لا قفل تبعيات'} |`);
out(`| ملفات أطول من 700 سطر | ${large.length} |`);
if (!eslint.skipped && eslint.rules.size) {
  out(); out('## أكثر القواعد مخالفة (ESLint)');
  out('| القاعدة | العدد |\n|---|---|');
  for (const [rule, count] of top(eslint.rules, 12)) out(`| \`${rule}\` | ${count} |`);
  out(); out('## أكثر الملفات حاجة للتنظيف');
  for (const [file, score] of top(eslint.files, 10)) out(`- \`${file}\` (${score})`);
}
if (large.length) { out(); out('## الملفات الطويلة'); for (const item of large.slice(0, 10)) out(`- \`${item.file}\`: ${item.lines} سطرًا`); }
if (dup.clones.length) { out(); out('## أكبر التكرارات'); for (const clone of dup.clones) out(`- ${clone}`); }
if (unused.files.length) { out(); out('## ملفات لا يستوردها أحد (تحقق قبل الحذف: قد تكون مداخل غير مسجّلة)'); for (const file of unused.files.slice(0, 15)) out(`- \`${file}\``); }
if (unused.dependencies.size) { out(); out('## تبعيات للمراجعة'); for (const item of [...unused.dependencies].slice(0, 15)) out(`- ${item}`); }
if (notes.length) { out(); out('## ملاحظات'); for (const note of notes) out(`- ${note}`); }
out(); out('> التقرير للمعلومات فقط: لا يوقف نشرًا ولا يعدّل ملفًا. لا يُحذف شيء ولا يُصلَح على نطاق واسع إلا بخطة واختبارات.');

const text = lines.join('\n') + '\n';
const target = valueOf('--out');
if (target) fs.writeFileSync(path.resolve(target), text); else process.stdout.write(text);
const highVulnerabilities = audit.some(a => a.critical + a.high > 0);
process.exit(strict && (eslintErrors > 0 || highVulnerabilities) ? 1 : 0);
