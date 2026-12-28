---
name: currency-convert
description: Convert currency amounts (e.g. 100 USD to INR) using Frankfurter ECB reference rates with actual rate date.
allowed-tools: none
metadata:
  mode: online
  provider: frankfurter
  category: utility
  version: "1.0.0"
  example: "100 USD kitne INR hain?"
---

# Currency Convert (Frankfurter)

Fetches reference exchange rates from Frankfurter v1 (`api.frankfurter.dev`) and calculates the converted amount locally.

## Rules
- Show the exact ECB rate date and rounding.
- Never describe reference rates as live bank or card quotes.
- Validate supported ISO-4217 currency codes cleanly.
