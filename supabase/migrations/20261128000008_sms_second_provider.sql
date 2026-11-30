-- =====================================================================
-- CRAVINGS second SMS provider (EbulkSMS)  (RUN after 000007)
-- A sender name has to be registered with EACH SMS provider before it can be used through that provider,
-- so approvals are now recorded per provider. Additive; existing approvals are kept.
-- =====================================================================

insert into public.providers (code, name) values ('ebulksms', 'EbulkSMS') on conflict (code) do nothing;

-- Termii stays primary. EbulkSMS is the fallback. Change the order in Admin > Routing.
insert into public.provider_services (provider_code, service_code, priority) values ('ebulksms', 'bulk_sms', 2)
on conflict do nothing;

alter table public.sms_sender_ids
  add column if not exists approved_providers text[] not null default '{}';

-- Everything approved until now was approved through Termii.
update public.sms_sender_ids set approved_providers = array['termii']
where status = 'approved' and cardinality(approved_providers) = 0;

-- The default sender name every customer may use, and where it is registered.
-- Falls back to the SMS_DEFAULT_SENDER environment variable (registered on Termii) if this row is empty.
insert into public.app_settings (key, value) values ('sms', jsonb_build_object('default_sender', '', 'default_providers', '[]'::jsonb))
on conflict (key) do nothing;
