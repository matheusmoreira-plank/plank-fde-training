-- Every activity is a known kind, with events, and spend never negative
select person, day, kind, events, dollars
from activity
where kind not in ('chat', 'request', 'document', 'voice')
  or events < 1 or dollars < 0
