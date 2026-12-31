-- A week's active people never exceed the people who had joined by then
select w.tenant, w.week, w.active_people
from {{weekly-active-people}} w
where w.active_people > (
  select count(*) from people p
  where p.tenant = w.tenant and p.joined_on < w.week + interval 7 day
)
