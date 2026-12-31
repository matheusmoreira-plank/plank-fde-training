-- Retention by weekly cohort
-- A cohort is the people who joined in one week. For each week since,
-- the share of the cohort active that week. Week 0 is the week they
-- joined.
with cohorts as (
  select person, date_trunc('week', joined_on)::date as cohort
  from people
),
sizes as (
  select cohort, count(*) as cohort_size from cohorts group by cohort
),
active as (
  select distinct c.cohort, a.person,
    date_diff('week', c.cohort, date_trunc('week', a.day)) as weeks_since
  from activity a join cohorts c using (person)
)
select
  a.cohort,
  a.weeks_since,
  s.cohort_size,
  count(*) as retained,
  round(count(*) / s.cohort_size, 3) as share
from active a join sizes s using (cohort)
group by a.cohort, a.weeks_since, s.cohort_size
order by a.cohort, a.weeks_since
