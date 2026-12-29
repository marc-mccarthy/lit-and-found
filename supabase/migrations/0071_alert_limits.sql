-- Two limits on the phone alerts of 0058. No alert goes out from 10 pm to 7 am Central time: every display is in or
-- near Minnesota and none carries a time zone. And one person gets at most 5 alerts a night, however many of the
-- displays and tours they follow light up.
set search_path = public, extensions;

create function alerts_quiet_at(p_at timestamptz) returns boolean
language sql stable
set search_path = public, extensions
as $$ select extract(hour from p_at at time zone 'America/Chicago') not between 7 and 21 $$;

create function alerts_quiet() returns boolean
language sql stable
set search_path = public, extensions
as $$ select alerts_quiet_at(now()) $$;

-- Same as 0069's due_pushes, with the two limits. An alert held back by either is not marked as sent.
create or replace function due_pushes() returns table (token text, user_id uuid, title text, body text, url text)
language sql security definer
set search_path = public, extensions
as $$
  with picked as (
    select k.* from wanted_pushes() k
    where not alerts_quiet()
      and not exists (select 1 from push_sent s
                      where s.user_id = k.user_id and s.kind = k.kind and s.target_id = k.target_id
                        and s.sent_at > now() - interval '12 hours')
  ),
  reach as (
    select k.user_id, k.kind, k.target_id, k.title, k.body, k.url, p.token
    from picked k
    join push_tokens p on p.user_id = k.user_id
     and case k.kind when 'display' then p.follows else p.tours and not (k.as_display and p.follows) end
  ),
  -- A person's place in tonight's count: the alerts already sent in the last 12 hours, then these by name.
  counted as (
    select r.*, dense_rank() over (partition by r.user_id order by r.kind, r.title, r.target_id)
                + (select count(*) from push_sent s
                   where s.user_id = r.user_id and s.sent_at > now() - interval '12 hours') as nth
    from reach r
  ),
  marked as (
    insert into push_sent (user_id, kind, target_id)
    select distinct user_id, kind, target_id from counted where nth <= 5
    on conflict (user_id, kind, target_id) do update set sent_at = now()
    returning user_id, kind, target_id
  )
  select r.token, r.user_id, r.title, r.body, r.url
  from counted r
  join marked m using (user_id, kind, target_id)
  order by r.token, r.url;
$$;

revoke execute on function alerts_quiet_at(timestamptz), alerts_quiet() from public, anon, authenticated;
