-- Weekly active people, by tenant
-- A person is active in a week when they did anything in WorkBot that
-- week: a chat, a request, a document or a call. Weeks start on Monday.
select
  tenant,
  date_trunc('week', day)::date as week,
  count(distinct person) as active_people
from activity
group by tenant, week
order by week, tenant
