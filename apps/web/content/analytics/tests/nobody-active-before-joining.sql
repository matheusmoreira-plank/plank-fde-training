-- Nobody is active before the day they joined
select a.person, a.day, p.joined_on
from activity a join people p using (person)
where a.day < p.joined_on
