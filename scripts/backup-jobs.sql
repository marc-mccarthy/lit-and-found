-- The scheduled jobs as statements that schedule them again: Supabase's dump leaves the cron schema out.
select format('select cron.schedule(%L, %L, %L);', jobname, schedule, command) from cron.job order by jobid;
