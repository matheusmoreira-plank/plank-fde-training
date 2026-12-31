-- Use by kind, by month
-- What people do in WorkBot each month: chats, requests, documents and
-- calls, as events, and the people who did each.
select
  date_trunc('month', day)::date as month,
  kind,
  sum(events)::bigint as events,
  count(distinct person) as people
from activity
group by month, kind
order by month, kind
