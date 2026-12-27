#!/usr/bin/env node
// فحص نسخة قاعدة البيانات قبل استرجاعها (5.3.4): مو بس الترويسة.
// نقبل بس الشكل اللي يطلعه pg_dump --data-only لجداول التطبيق: إعدادات الجلسة، COPY لجداول معروفة وبياناتها،
// إيقاف/تشغيل المشغلات لنفس الجداول، والتعليقات. أي أمر ثاني (DROP، CREATE، GRANT، دالة، \! أمر نظام، \i ملف...) = رفض.
// الاستخدام: node tools/dump-check.mjs dump.sql [sha256]   (لو انعطت البصمة لازم تطابق)
// يطبع DUMP_OK أو DUMP_REJECTED مع السبب، ورمز الخروج 0/1
import fs from 'node:fs';
import crypto from 'node:crypto';

const [file, wantSha] = process.argv.slice(2);
const ALLOWED = new Set(['workspaces', 'members', 'properties', 'units', 'documents', 'doc_keys', 'categories', 'invites', 'alert_dismissals',
  'activity', 'usage_monthly', 'scan_keys', 'currency_checks', 'wa_links']);
const errs = [];
let buf;
try { buf = fs.readFileSync(file); } catch (e) { console.log('DUMP_REJECTED ما قدرنا نقرا الملف'); process.exit(1); }
if (wantSha && crypto.createHash('sha256').update(buf).digest('hex') !== wantSha) errs.push('بصمة الملف ما تطابق البصمة المحفوظة وقت النسخ');
const lines = buf.toString('utf8').split('\n');
if (!/^--\s*$/.test(lines[0] || '') || !lines.slice(0, 5).some((l) => l === '-- PostgreSQL database dump')) errs.push('مو ترويسة pg_dump');
if (!lines.some((l) => l === '-- PostgreSQL database dump complete')) errs.push('النسخة ناقصة (ما فيها نهاية pg_dump)');
const SAFE = [
  /^$/, /^--( .*)?$/,
  /^SET (statement_timeout|lock_timeout|idle_in_transaction_session_timeout|transaction_timeout|client_encoding|standard_conforming_strings|check_function_bodies|xmloption|client_min_messages|row_security) = [\w'.-]+;$/,
  /^SET SESSION AUTHORIZATION DEFAULT;$/,
  /^SELECT pg_catalog\.set_config\('search_path', '', false\);$/,
  /^\\(un)?restrict [A-Za-z0-9]+$/,
];
let inCopy = null, copies = 0, rows = 0;
for (let i = 0; i < lines.length; i++) {
  const l = lines[i];
  if (inCopy) { if (l === '\\.') { inCopy = null; continue; } rows++; continue; }
  let m;
  if ((m = l.match(/^COPY public\.([a-z_]+) \(([a-z_, ]+)\) FROM stdin;$/))) {
    if (!ALLOWED.has(m[1])) { errs.push(`سطر ${i + 1}: جدول مو من جداول التطبيق (${m[1]})`); break; }
    inCopy = m[1]; copies++; continue;
  }
  if ((m = l.match(/^ALTER TABLE public\.([a-z_]+) (DISABLE|ENABLE) TRIGGER ALL;$/))) {
    if (!ALLOWED.has(m[1])) errs.push(`سطر ${i + 1}: مشغلات جدول غير معروف (${m[1]})`);
    continue;
  }
  if ((m = l.match(/^SELECT pg_catalog\.setval\('public\.([a-z_]+)', \d+, (true|false)\);$/))) continue;
  if (SAFE.some((r) => r.test(l))) continue;
  errs.push(`سطر ${i + 1}: أمر مو مسموح في نسخة بيانات: ${JSON.stringify(l.slice(0, 80))}`);
  if (errs.length > 5) break;
}
if (inCopy) errs.push(`بيانات ${inCopy} ما انتهت (النسخة مقصوصة)`);
if (!copies) errs.push('ما فيها بيانات');
if (errs.length) { console.log('DUMP_REJECTED ' + errs.join(' | ')); process.exit(1); }
console.log(`DUMP_OK ${copies} جدول، ${rows} سطر`);
