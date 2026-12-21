---
title: Handling a chargeback
owner: finance
updated: "2026-11-24"
summary: What Finance does when a customer disputes a card payment with their bank, from the dispute notice to the bank's decision.
---

## Log a new chargeback notice the day it arrives

A chargeback starts when the card processor posts a dispute notice to Billing
Hub, the billing system. Finance checks for notices every business day.

1. File a Finance request in WorkBot the same day, with the invoice number,
   amount, reason code and response deadline.
2. Mark the invoice as Disputed in Billing Hub, which blocks refunds on it.
3. Note the dispute on the customer's ticket in Support Desk, so no agent issues
   a refund.

## Meet the deadline to respond to a chargeback

The card processor gives us 10 calendar days from the notice to respond, and
Finance aims to submit within 7. Miss it and the bank finds for the customer
automatically. The processor charges a $15 fee per dispute, whatever the
outcome.

## Gather the evidence that a disputed payment was valid

Collect the evidence that answers the reason code on the notice. Most disputes
need:

- the invoice and the plan the customer chose;
- the terms accepted at signup, with the date;
- login and usage records from after the charge;
- the ticket history, including any refund request;
- the renewal or cancellation notice we sent.

Support sends the ticket history within 2 business days of Finance asking.
Export login records on day one, before the application logs expire (see
policies/data-retention).

## Decide whether to contest or accept a chargeback

Finance decides once the evidence is in. Contest when it shows the customer
agreed to the charge and used the service. Accept when the charge was a genuine
error, or the customer qualified for a refund we didn't give (see
policies/customer-refunds). Accepting a chargeback over $1,000 needs a Finance
team lead's approval.

## Submit the chargeback response and record the outcome

Send the response through Billing Hub as one PDF, with a cover note answering
the reason code. The bank usually decides within 60 to 75 days. Then update the
invoice, close the WorkBot request and tell Support the outcome. Finance
reconciles chargebacks with refunds at month end.
