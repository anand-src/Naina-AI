---
name: study-quiz
description: Start a local-scored computer science practice quiz using Open Trivia DB with one question at a time and safe HTML decoding.
allowed-tools: none
metadata:
  mode: online
  provider: opentdb
  category: study
  version: "1.0.0"
  example: "Computer science ka quiz start karo"
---

# Study Quiz (Open Trivia DB)

Fetches a bounded computer science question batch (`category=18`) from Open Trivia DB and runs the quiz locally.

## Rules
- Honor at least 5-second request spacing.
- Shuffle answer choices and track score locally — never send private answers back.
- Clearly label questions as general practice material, NOT official BCA or AMCAT exam questions.
