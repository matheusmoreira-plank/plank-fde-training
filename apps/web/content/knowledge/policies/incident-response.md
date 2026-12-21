---
title: Incident response
owner: operations
updated: "2026-08-27"
summary: How we declare, run and learn from an incident that affects customers or the business.
---

## Incident severity levels

- **SEV1:** the product is down, or data is at risk, for many customers. Page
  the on-call lead at once.
- **SEV2:** a major feature is broken, or a large customer is blocked.
  Respond within 30 minutes.
- **SEV3:** a minor feature is degraded and there is a workaround. Handle it
  in working hours.

## Declare an incident

Anyone can declare an incident. Open an incident channel, post what you see
and the severity you think it is, and page the on-call lead for a SEV1 or
SEV2. It's better to declare and downgrade than to wait.

## Roles during an incident

- **Incident lead:** runs the response, makes the calls and keeps the
  timeline.
- **Communications lead:** updates the status page and Support every 30
  minutes for a SEV1, and every hour for a SEV2.
- **Responders:** investigate and fix, and report back to the incident lead.

## Review an incident after it ends

The incident lead writes a blameless review within 5 business days of a SEV1
or SEV2. It covers the timeline, the cause, what went well and the follow-up
actions, each with an owner and a date.
