-- Bills Center 5.3.5 (P0.5): إضافة فقط. ما نحذف أي مستند أو عمود أو ملف.
-- 1) الدفتر (ledger): نفس تاريخ التقرير في كل مكان، والسند اللي يسدد مستند مربوط ما ينحسب مرة ثانية
-- 2) تغيير خدمة/تصنيف مستند: نعيد فحص المستندات المربوطة فيه (نص الربط ما يكشف مستند من خدمة ثانية)
-- 3) بيانات قديمة: نصوص ربط انكتبت قبل الحماية وتكشف مستند من خدمة ثانية تصير عامة (الأصل محفوظ في جدول خاص)
-- 4) دوال ترجع بيانات مساحات ثانية لأي مستخدم مسجّل: نقفلها
-- التراجع: supabase/rollback/20261229000001_v535_down.sql (يرجع الدفتر والمشغل كما في 5.3.4)

-- ============ 1) الدفتر ============
-- تاريخ التقرير الموحد: تاريخ المستند ← شهر الفاتورة ← بداية العقد ← تاريخ الإنشاء الأصلي ← تاريخ الإنشاء (يوم UTC)
-- نفس ترتيب التطبيق (docDay) والمساعد (functions/ask). مواعيد الاستحقاق وفترة الخدمة أعمدتها لحالها وما تتغير
create or replace function public.report_date(d public.documents) returns date
language sql immutable set search_path = '' as $$
  select coalesce(d.doc_date, d.bill_month, d.start_date, (d.orig_created_at at time zone 'utc')::date, (d.created_at at time zone 'utc')::date)
$$;
grant execute on function public.report_date(public.documents) to authenticated;

-- السند المربوط بفاتورة أو فاتورة خدمة أو بمستند ما يشوفه المستخدم = دفعة، ما يدخل المجموع (المستند نفسه انحسب)
-- سند الإيجار المربوط بعقد، والسند غير المربوط: ينحسب
create or replace view public.ledger with (security_invoker = true) as
select d.id, d.workspace_id, d.kind, d.direction, d.property_id, d.unit_id,
  public.report_date(d) as on_date,
  case when d.kind = 'receipt' then d.paid_amount when d.doc_subtype = 'credit_note' then -abs(d.amount) else d.amount end as amount,
  d.currency
from public.documents d
where d.direction in ('in', 'out') and d.currency_confirmed
  and (case when d.kind = 'receipt' then d.paid_amount else d.amount end) is not null
  and not (d.kind = 'receipt' and d.linked_id is not null
           and coalesce((select l.kind from public.documents l where l.id = d.linked_id), 'hidden') <> 'lease');

-- ============ 2) تغيير الخدمة أو التصنيف ============
-- قبل: إعادة الفحص بس لما يتغير عقد أو فاتورة، وبس لأعمدة العملة والوحدة والتواريخ والرقم والنوع.
-- الحين: أي مستند (فاتورة كهرباء أو ماء أيضاً) ولما يتغير التصنيف أو الخدمة كمان
create or replace function public.documents_v53_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if pg_trigger_depth() > 2 then return null; end if;
  update public.documents set updated_at = now()
    where workspace_id = new.workspace_id and id <> new.id and linked_id = new.id;
  return null;
end $$;
drop trigger if exists documents_v53_after on public.documents;
create trigger documents_v53_after after update of currency, unit_id, start_date, end_date, cancel_date, doc_no, kind, category_id, service
  on public.documents for each row execute function public.documents_v53_after();

-- ============ 3) نصوص الربط القديمة ============
create table if not exists public.v535_link_backup (
  document_id uuid primary key references public.documents (id) on delete cascade,
  link_note text, link_issue text, saved_at timestamptz not null default now()
);
alter table public.v535_link_backup enable row level security;
revoke all on public.v535_link_backup from public, anon, authenticated;

insert into public.v535_link_backup (document_id, link_note, link_issue)
select d.id, d.link_note, d.link_issue
from public.documents d left join public.documents l on l.id = d.linked_id
where (d.link_note is not null and l.id is not null and public.vis_class(l.kind, l.category_id) <> public.vis_class(d.kind, d.category_id)
       and d.link_note is distinct from 'مربوط بـ' || public.kind_ar(l.kind))
   or d.link_issue like 'ربطته بعقد المستأجر %'
on conflict (document_id) do nothing;

-- التنظيف بدون تشغيل مشغلات الحساب (ما تتغير مبالغ ولا أسباب مراجعة ولا «آخر تعديل»)، وكل مشغل يرجع لحالته
do $$
declare t record; was text[] := '{}';
begin
  for t in select tgname from pg_trigger where tgrelid = 'public.documents'::regclass and not tgisinternal and tgenabled <> 'D' loop
    was := was || t.tgname::text;
    execute format('alter table public.documents disable trigger %I', t.tgname);
  end loop;
  update public.documents d set link_note = 'مربوط بـ' || public.kind_ar(l.kind)
    from public.documents l
    where l.id = d.linked_id and d.link_note is not null
      and public.vis_class(l.kind, l.category_id) <> public.vis_class(d.kind, d.category_id)
      and d.link_note is distinct from 'مربوط بـ' || public.kind_ar(l.kind);
  update public.documents set link_issue = 'ربطته بعقد حسب اسم المستأجر، تأكد منه' where link_issue like 'ربطته بعقد المستأجر %';
  for i in 1 .. coalesce(array_length(was, 1), 0) loop
    execute format('alter table public.documents enable trigger %I', was[i]);
  end loop;
end $$;

-- ============ 4) دوال تكشف بيانات مساحات ثانية ============
-- actor_name(مساحة، مستخدم) كانت ترجع اسم أي عضو في أي مساحة لأي مستخدم مسجّل.
-- تستخدمها دوال الخادم بس (تشتغل بصلاحية صاحبها)، فالمستخدم ما يحتاج ينفذها مباشرة
revoke execute on function public.actor_name(uuid, uuid) from public, anon, authenticated;
-- ws_plan تبقى (قبول الدعوة يحتاجها قبل العضوية، والتطبيق يستخدمها). تكشف اسم الخطة بس لمن يعرف معرّف المساحة: موثقة كحد متبقي منخفض
-- هل مسار الملف مستخدم؟ كانت تجاوب عن ملفات مساحات ثانية. الحين تجاوب لعضو المساحة بس (نفس النتيجة داخل سياسات التخزين)
create or replace function public.storage_doc_unused(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_member(public.path_ws(p_name)) and not exists (select 1 from public.storage_docs(p_name))
$$;
