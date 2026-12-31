-- No cohort retains more people than it had, or a share past 1
select * from {{retention-by-weekly-cohort}}
where retained > cohort_size or share > 1 or weeks_since < 0
