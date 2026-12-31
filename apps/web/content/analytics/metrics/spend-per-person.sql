-- Model spend per active person, by tenant and month
-- The model's dollars over the people active that month, in that tenant.
-- A request filed on a form costs nothing; a chat, a document or a call
-- costs its model calls.
select
  tenant,
  date_trunc('month', day)::date as month,
  round(sum(dollars), 4) as dollars,
  count(distinct person) as active_people,
  round(sum(dollars) / count(distinct person), 4) as dollars_per_person
from activity
group by tenant, month
order by month, tenant
