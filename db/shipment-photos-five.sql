-- Up to 5 photos per shipment, for normal and unknown-owner shipments. Additive; run once.
-- photos is an ordered list of {"k": object key, "b": bytes}. photo_key / photo_bytes (and photo2_* on
-- shipments) keep mirroring the first photos so older code and the link function keep working.
begin;

alter table public.sb_shipments add column if not exists photos jsonb not null default '[]'::jsonb;
alter table public.sb_unknown_shipments add column if not exists photos jsonb not null default '[]'::jsonb;
alter table public.sb_shipments drop constraint if exists sb_shipments_photos_max;
alter table public.sb_shipments add constraint sb_shipments_photos_max check (jsonb_typeof(photos)='array' and jsonb_array_length(photos)<=5);
alter table public.sb_unknown_shipments drop constraint if exists sb_unknown_photos_max;
alter table public.sb_unknown_shipments add constraint sb_unknown_photos_max check (jsonb_typeof(photos)='array' and jsonb_array_length(photos)<=5);

-- Backfill from the existing single / second photo columns.
update public.sb_shipments set photos=(
  select coalesce(jsonb_agg(x order by o),'[]'::jsonb) from (
    select 1 o,jsonb_build_object('k',photo_key,'b',photo_bytes) x where photo_key is not null
    union all select 2,jsonb_build_object('k',photo2_key,'b',photo2_bytes) where photo2_key is not null) s)
 where photos='[]'::jsonb and (photo_key is not null or photo2_key is not null);
update public.sb_unknown_shipments set photos=jsonb_build_array(jsonb_build_object('k',photo_key,'b',photo_bytes))
 where photos='[]'::jsonb and photo_key is not null;

-- Audit log keeps leaving storage keys out.
create or replace function public.sb_audit_change() returns trigger language plpgsql security invoker set search_path='' as $$
declare before_row jsonb;after_row jsonb;entity_key text;
begin
 if tg_op<>'INSERT' then before_row=to_jsonb(old)-'salt'-'password_hash'-'photo_key'-'photo_bytes'-'photo2_key'-'photo2_bytes'-'photos';end if;
 if tg_op<>'DELETE' then after_row=to_jsonb(new)-'salt'-'password_hash'-'photo_key'-'photo_bytes'-'photo2_key'-'photo2_bytes'-'photos';end if;
 entity_key=coalesce(after_row->>'id',before_row->>'id',after_row->>'code',before_row->>'code',after_row->>'trip_code',before_row->>'trip_code',after_row->>'category',before_row->>'category','');
 insert into public.sb_audit(actor,entity,entity_id,action,before_data,after_data,batch_id)
 values(public.sb_request_actor(),tg_table_name,entity_key,tg_op,before_row,after_row,coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb->>'x-sb-batch');
 if tg_op='DELETE' then return old;end if;return new;
end $$;

-- Put one photo of an unknown-owner shipment in slot 1..5 (replace, or add as the next slot).
create or replace function public.sb_unknown_photo_slot(p_id uuid,p_slot integer,p_key text,p_bytes bigint,p_expected timestamptz)
returns public.sb_unknown_shipments language plpgsql security invoker set search_path='' as $$
declare actor text:=public.sb_service_role(array['admin','staff','warehouse']); r public.sb_unknown_shipments; list jsonb;
begin
 select * into r from public.sb_unknown_shipments where id=p_id for update;
 if not found or r.status<>'unresolved' then raise exception 'SB:الشحنة غير موجودة أو تم ربطها؛ حدّث القائمة.';end if;
 if r.updated_at is distinct from p_expected then raise exception 'SB:تغيرت الشحنة؛ حدّث القائمة قبل رفع الصورة.';end if;
 if p_key not like 'unknown/'||p_id::text||'/%' or not exists(select 1 from public.sb_photo_objects where object_key=p_key and bytes=p_bytes) then
  raise exception 'SB:الصورة غير مسجلة في التخزين.';
 end if;
 list:=case when jsonb_array_length(r.photos)>0 then r.photos
            when r.photo_key is not null then jsonb_build_array(jsonb_build_object('k',r.photo_key,'b',r.photo_bytes))
            else '[]'::jsonb end;
 if p_slot is null or p_slot<1 or p_slot>5 or p_slot>jsonb_array_length(list)+1 then raise exception 'SB:رقم الصورة غير صالح؛ الحد 5 صور.';end if;
 if p_slot<=jsonb_array_length(list) then list:=jsonb_set(list,array[(p_slot-1)::text],jsonb_build_object('k',p_key,'b',p_bytes));
 else list:=list||jsonb_build_array(jsonb_build_object('k',p_key,'b',p_bytes)); end if;
 update public.sb_unknown_shipments set photos=list,photo_key=list->0->>'k',photo_bytes=(list->0->>'b')::bigint where id=p_id returning * into r;
 return r;
end $$;
revoke all on function public.sb_unknown_photo_slot(uuid,integer,text,bigint,timestamptz) from public,anon,authenticated;
grant execute on function public.sb_unknown_photo_slot(uuid,integer,text,bigint,timestamptz) to service_role;

-- Linking an unknown shipment carries all of its photos to the customer's shipment.
do $$
declare def text:=pg_get_functiondef('public.sb_unknown_link(uuid,jsonb,timestamptz)'::regprocedure); fixed text;
begin
 if position('r.photos' in def)>0 then return; end if;
 fixed:=replace(replace(def,'photo_key,photo_bytes,category)','photo_key,photo_bytes,photos,category)'),'r.photo_key,r.photo_bytes,','r.photo_key,r.photo_bytes,r.photos,');
 if fixed=def or (length(fixed)-length(def))<>length(',photos')+length('r.photos,') then raise exception 'sb_unknown_link did not match the expected text'; end if;
 execute fixed;
end $$;

commit;
