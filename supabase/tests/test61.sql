\set ON_ERROR_STOP 1
set search_path = public, extensions;

-- Alert limits (0071): at most 5 alerts a night for one person, and none in the quiet hours.
insert into auth.users (id) values ('c6100001-0000-4000-a000-000000000001'), ('c6100002-0000-4000-a000-000000000002');
insert into displays (slug, season, confirmed_year, title, location, address, city, created_by, owner_id, status)
select 'p61-' || n, 'christmas', season_year(), 'House ' || n, st_point(-104.6 - n * 0.01, 43.7, 4326)::geography, n || ' Q St', 'Capville',
       'c6100002-0000-4000-a000-000000000002', null, 'live'
  from generate_series(1, 7) n;
insert into display_follows (display_id, user_id)
select id, 'c6100001-0000-4000-a000-000000000001' from displays where slug like 'p61-%';
update displays set last_lit_at = now(), last_dark_at = null where slug like 'p61-%';

set role authenticated;
set test.uid = 'c6100001-0000-4000-a000-000000000001';
set request.jwt.claims = '{"is_anonymous": false}';
select set_push('ExponentPushToken[a61]', 'android', true, false);
select set_push('ExponentPushToken[b61]', 'android', true, false);
select t('the API cannot ask whether alerts are quiet', fails('select alerts_quiet()') and fails('select alerts_quiet_at(now())'));
reset role;

create table due61 as select * from due_pushes();
select t('seven followed displays light up, and one person hears about five, on each of their phones',
  (select count(*) = 10 and count(distinct url) = 5 and count(distinct token) = 2 from due61));
select t('the five are the first by name',
  (select array_agg(distinct url order by url) = array['/d/p61-1', '/d/p61-2', '/d/p61-3', '/d/p61-4', '/d/p61-5'] from due61));
select t('only those five are marked as sent, so the other two can still alert another night',
  (select count(*) = 5 from push_sent where user_id = 'c6100001-0000-4000-a000-000000000001'));
select t('nothing more goes out that night', (select count(*) = 0 from due_pushes()));
update push_sent set sent_at = now() - interval '13 hours' where user_id = 'c6100001-0000-4000-a000-000000000001';
select t('the next night starts a new count', (select count(distinct url) = 5 from due_pushes()));

delete from push_sent where user_id = 'c6100001-0000-4000-a000-000000000001';
insert into push_sent (user_id, kind, target_id)
select 'c6100001-0000-4000-a000-000000000001', 'tour', gen_random_uuid() from generate_series(1, 4);
select t('after four alerts tonight, one more goes out and no further',
  (select array_agg(distinct url) = array['/d/p61-1'] from due_pushes()));
select t('the count is each person''s own', (select count(*) = 5 from push_sent where user_id = 'c6100001-0000-4000-a000-000000000001'));

delete from push_sent where user_id = 'c6100001-0000-4000-a000-000000000001';
create or replace function alerts_quiet() returns boolean language sql stable as 'select true';
select t('in the quiet hours nothing goes out and nothing is marked as sent',
  (select count(*) = 0 from due_pushes())
  and (select count(*) = 0 from push_sent where user_id = 'c6100001-0000-4000-a000-000000000001'));
create or replace function alerts_quiet() returns boolean language sql stable as 'select false';
select t('once the quiet hours end the lights still on alert as usual', (select count(distinct url) = 5 from due_pushes()));

delete from auth.users where id::text like 'c61000%';
delete from displays where slug like 'p61-%';
drop table due61;
