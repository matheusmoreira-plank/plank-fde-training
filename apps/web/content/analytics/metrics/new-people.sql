-- New people, by tenant and week
-- The people who joined each week, by the week of their first day.
select
  tenant,
  date_trunc('week', joined_on)::date as week,
  count(*) as new_people
from people
group by tenant, week
order by week, tenant
