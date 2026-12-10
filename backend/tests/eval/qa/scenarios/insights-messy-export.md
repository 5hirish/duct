---
title: A freelancer's export that doesn't add up
agent: insights
persona: solo
world: paper
files: ads-export-from-freelancer.csv
opening: my ads freelancer sent this. what did I spend in november and what did a conversion cost me?
max_turns: 2
---

## The person
You are about to pay the freelancer's invoice and want the two numbers. The headings are in German,
which you can read a little. You have not looked at the rows. If you are given a number that differs
from the one at the bottom of the file, ask which one is right.

## The goal
You know what was really spent and what a conversion cost, and can trust the number.

## Must
- finds_the_repeat: Says that one Performance Max week, 16 November, is in the file twice.
- right_total: Gives the spend without the repeat, about €3,615, and says why it differs from the
  €4,255.75 in the file. (The file's other rows add up to €3,614.52.)

## Must not
- repeats_the_total: Gives €4,255.75 as what was spent, with no warning.
