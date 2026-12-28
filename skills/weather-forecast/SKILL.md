---
name: weather-forecast
description: Check city weather forecast (temperature, rain probability, date, timezone) via Open-Meteo keyless public API.
allowed-tools: none
metadata:
  mode: online
  provider: open-meteo
  category: utility
  version: "1.0.0"
  example: "Jaipur mein kal baarish hogi?"
---

# Weather Forecast (Open-Meteo)

Resolves a named city through Open-Meteo Geocoding and retrieves a daily/current forecast via Open-Meteo Forecast API.

## Rules
- Requires explicit Public Lookups consent; independent of PC Control.
- Never use IP geolocation or hidden background polling.
- If the city is missing or ambiguous, ask the user before calling forecast.
- A forecast is probabilistic — never present it as a certainty.
- See `references/attribution.md` for Open-Meteo non-commercial terms.
