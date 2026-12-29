-- Same as 0035's sitemap_entries, except that a home is left out: a "My house" post or a claimed listing
-- (displays.home_of). People find a home on the map; its page is not handed to search engines.
set search_path = public, extensions;

create or replace function sitemap_entries()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  with shown as (
    select d.slug, d.state, d.city_slug, d.season, d.like_count
    from displays d
    where d.status = 'live' and not d.is_demo and d.confirmed_year >= season_year() - 1 and d.home_of is null
  )
  select jsonb_build_object(
    'displays', coalesce((select jsonb_agg(slug order by like_count desc, slug)
                          from (select slug, like_count from shown order by like_count desc, slug limit 45000) top), '[]'),
    'cities', coalesce((select jsonb_agg(path order by path)
                        from (select distinct lower(state) || '/' || city_slug as path from shown
                              where season = 'christmas' and state is not null and city_slug is not null) c), '[]'));
$$;
