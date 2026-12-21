---
title: Writing a postmortem
owner: operations
updated: "2026-10-08"
summary: The postmortem template, who writes it, and the deadlines from the end of an incident to its last follow-up action.
---

## Know when an incident needs a postmortem and who writes it

The postmortem is the blameless review that policies/incident-response requires
after an incident. The incident lead writes it, with help from the responders.

- SEV1 and SEV2: always, by the deadline the policy sets.
- SEV3: only when Support or the incident lead asks. Write a short version
  within 10 business days.

## Meet the postmortem deadlines day by day

Count business days from the day the incident closes.

- Day 1: copy the template into the incident's Operations request in WorkBot,
  with the timeline from the incident channel.
- Day 3: share the draft with the responders and the communications lead.
- Day 4: hold a 30-minute review meeting to agree the cause and the actions.
- Day 5: publish it on the request and post the link in the incident channel.

## Fill in the postmortem template

Every postmortem uses these sections, in this order.

1. Summary: what happened, in 2 or 3 sentences.
2. Impact: how long it lasted, the features and plans affected (Starter,
   Business, Enterprise) and the number of support tickets.
3. Timeline: times in Lisbon time, from the first sign of trouble to the close.
4. Cause: the technical cause and the conditions that let it happen.
5. Detection: how we found out, and how long that took.
6. What went well, and what went badly.
7. Follow-up actions, each with an owner team and a due date.

## Keep the postmortem blameless

A postmortem looks for weak systems, not guilty people. Write about systems,
decisions and missing safeguards. Use roles, such as "the on-call lead", never a
person's name. Ask "what made this easy to get wrong?", not "who did it?".

## Track the postmortem follow-up actions until they're done

File each action as a request in WorkBot for the team that owns it. SEV1 actions
are due within 30 days, and SEV2 actions within 60 days. Operations reviews the
open actions every Monday and raises any overdue one with the owning team's
lead.
