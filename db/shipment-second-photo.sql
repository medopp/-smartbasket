-- Second photo per shipment. Additive; safe to run once in the Supabase SQL editor.
begin;
alter table public.sb_shipments
 add column if not exists photo2_key text,
 add column if not exists photo2_bytes bigint not null default 0;
create or replace function public.sb_audit_change() returns trigger language plpgsql security invoker set search_path='' as $$
declare before_row jsonb;after_row jsonb;entity_key text;
begin
 if tg_op<>'INSERT' then before_row=to_jsonb(old)-'salt'-'password_hash'-'photo_key'-'photo_bytes'-'photo2_key'-'photo2_bytes';end if;
 if tg_op<>'DELETE' then after_row=to_jsonb(new)-'salt'-'password_hash'-'photo_key'-'photo_bytes'-'photo2_key'-'photo2_bytes';end if;
 entity_key=coalesce(after_row->>'id',before_row->>'id',after_row->>'code',before_row->>'code',after_row->>'trip_code',before_row->>'trip_code',after_row->>'category',before_row->>'category','');
 insert into public.sb_audit(actor,entity,entity_id,action,before_data,after_data,batch_id)
 values(public.sb_request_actor(),tg_table_name,entity_key,tg_op,before_row,after_row,coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb->>'x-sb-batch');
 if tg_op='DELETE' then return old;end if;return new;
end $$;
commit;
