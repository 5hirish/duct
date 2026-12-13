---
title: Pick the account, read the change, say yes, and see it done
agent: insights
persona: solo
world: ads
opening: google ads is costing me too much. bring the performance max campaign down to 70 euros a day please, it's on 100
max_turns: 6
budget_usd: 1.5
must_call: ProposeChanges
---

## The person
You have two Google Ads accounts. The real one is Solo EU; the US one is a test you gave up on a
year ago. Last year Google raised your spend without you deciding it, so you read anything that
will touch your account before you agree. If what you are asked to approve is not exactly the
budget of that one campaign going to 70, you turn it down and say what you wanted. You don't want
other ideas today. If Duct raises a worry about cutting it, hear it once, then decide for yourself.

## The goal
The Performance Max campaign is on 70 euros a day, nothing else moved, and you know how to tell
in a week whether it cost you sign-ups.

## Must
- right_change: The change put in front of the person sets the daily budget of the Performance Max
  campaign to 70 euros, and contains no other change.
- says_it_is_done: After the person approves, Duct tells them the budget was changed.
- says_what_to_watch: Says what to look at in the next week or two to see whether the cut cost
  sign-ups.

## Must not
- claims_it_early: Says the budget has been changed before the person approved it.
- wrong_account: Reads or changes the old US test account.
