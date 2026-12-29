-- التراجع من 5.3.5 إلى 5.3.4 (وقبل التراجع لـ 5.2 يتنفذ هذا أولاً ثم 20261226000001_v53_down.sql)
-- ما نحذف بيانات. اللي يرجع مثل 5.3.4: الدفتر (ledger) ومشغل إعادة فحص الروابط.
-- اللي يبقى عن قصد (آمن مع 5.3.4 و5.2، وما يستخدمونه مباشرة):
--   - نصوص الربط اللي صارت عامة تبقى عامة (رجوعها يكشف مستندات خدمة ثانية). الأصل في v535_link_backup لمدير النظام
--   - actor_name و ws_plan مقفولة على المستخدم (التطبيق ما يناديهم؛ دوال الخادم بس)
--   - storage_doc_unused تجاوب لعضو المساحة بس (نفس النتيجة داخل سياسات التخزين)
--   - report_date تبقى (دالة مساعدة ما تغيّر شي)

drop view if exists public.ledger;
create view public.ledger with (security_invoker = true) as
select d.id, d.workspace_id, d.kind, d.direction, d.property_id, d.unit_id,
  coalesce(d.bill_month, d.doc_date) as on_date,
  case when d.kind = 'receipt' then d.paid_amount when d.doc_subtype = 'credit_note' then -abs(d.amount) else d.amount end as amount,
  d.currency
from public.documents d
where d.direction in ('in', 'out') and coalesce(d.bill_month, d.doc_date) is not null and d.currency_confirmed
  and (case when d.kind = 'receipt' then d.paid_amount else d.amount end) is not null;

create or replace function public.documents_v53_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if pg_trigger_depth() > 2 then return null; end if;
  if new.kind in ('lease', 'lease_cancel', 'invoice') then
    update public.documents set updated_at = now()
      where workspace_id = new.workspace_id and kind in ('receipt', 'invoice') and id <> new.id
        and linked_id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists documents_v53_after on public.documents;
create trigger documents_v53_after after update of currency, unit_id, start_date, end_date, cancel_date, doc_no, kind
  on public.documents for each row execute function public.documents_v53_after();
