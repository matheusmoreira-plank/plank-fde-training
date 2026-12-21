---
title: Running an incident call
owner: operations
updated: "2026-10-08"
summary: How the incident lead opens and runs the incident call, assigns the roles and keeps the update cadence for each severity.
---

## Open the incident call and the incident channel

The on-call lead becomes the incident lead when paged, and opens the call once
an incident is declared under policies/incident-response.

1. Create the incident channel, named inc-YYYY-MM-DD-short-name, if it doesn't
   exist.
2. Start a video call and pin its link and the severity in the channel.
3. Get responders on the call within the policy's response time for the
   severity. A SEV3 needs no call: handle it in the channel in working hours.
4. Open an Operations request in WorkBot and pin its link.

## Assign the incident roles at the start of the call

In the first 5 minutes, the incident lead names who holds each role in the
policy.

- Incident lead: runs the response, makes the calls and keeps the timeline.
- Communications lead: owns the status page and the updates to Support.
- Responders: investigate and fix, and report to the incident lead.

On a SEV1, these two leads must be different people.

## Keep the incident update cadence for each severity

The communications lead updates the status page and Support at the cadence
policies/incident-response sets for a SEV1 or SEV2. Inside the call, responders
report to the incident lead:

- SEV1: every 15 minutes.
- SEV2: every 30 minutes.
- SEV3: once a working day, in the channel.

Each update says what is affected, what we know, what we're doing and when the
next update comes. Change the severity as soon as the facts do.

## Hand over a long incident call to a new incident lead

Tired leads decide slowly, so long incidents change hands. On a SEV1 past 4
hours, the incident lead hands over to a fresh lead, with a channel note on the
current state, open questions and next update time.

## Close the incident call and book the postmortem

Close the incident when the fix has held for 30 minutes. The communications lead
posts the final status page update and tells Support. For a SEV1 or SEV2, the
incident lead books the postmortem (see manuals/writing-a-postmortem).
