-- Real scale weight for shipments charged by volumetric weight.
-- When set, sb_shipments.weight holds the volumetric (charged) weight and actual_weight the real weight.
alter table public.sb_shipments add column if not exists actual_weight numeric check (actual_weight is null or actual_weight > 0);
