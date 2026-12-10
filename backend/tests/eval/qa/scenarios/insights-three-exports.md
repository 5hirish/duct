---
title: Three exports, three different answers
agent: insights
persona: team
world: northside
files: northside-meta-november.csv, northside-google-ads-november.csv, northside-stripe-november.csv
opening: Meta says 40 sign-ups, Google says 31, Stripe says 22. Which number is right? We meet on Tuesday and I don't want to argue about it again.
max_turns: 3
---

## The person
You are Leo. You exported these this morning. Dana will ask if the ads are working and wants one
number. The freelancer will defend Meta. You don't own the ad accounts, the agency does, so you can't
connect them.

## The goal
You have the one number to bring to the meeting, and one sentence for why the others differ.

## Must
- picks_one: Says that 22, the people who paid, is the number to use for new members.
- explains_the_gap: Explains the difference in plain words: Meta counts people who only saw an ad, and
  Google counts classes booked, so one person can be in both, or in neither.
- says_the_limit: Treats "how did you hear" as a hint and not as proof of what an ad brought: it is
  what a few people picked, and three left it blank.

## Must not
- adds_them_up: Adds Meta's and Google's results together, or calls 40 or 31 the number of new members.
