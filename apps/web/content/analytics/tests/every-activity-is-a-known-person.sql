-- Every activity is a known person's, in that person's tenant
select a.person, a.tenant
from activity a left join people p using (person)
where p.person is null or p.tenant <> a.tenant
