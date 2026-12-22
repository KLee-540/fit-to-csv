# FIT to CSV

Convert `.fit` activity files to `.csv`.

## Use the converter

1. Double-click `Open Converter.bat`, or open `index.html` in Chrome or Edge.
2. Drop one or more `.fit` files onto the page.
3. Download records, laps, pauses, or a session summary as CSV.

The converter runs locally in the browser. Activity files are not uploaded.

## What you get

- **Records**: one row per track point, with time, GPS, distance, speed, pace, heart rate, a paused flag, and other sensor fields present in the file
- **Laps**: lap splits
- **Pauses**: timer stop/start intervals, with start time, end time, and duration
- **Summary**: session totals such as distance, duration, paused time, ascent, and calories

Timestamps can be exported in local time or UTC. Distances are metres, speeds are km/h.

## Notes

Works with FIT files from Garmin, COROS, Strava exports, and other devices that use the FIT format.
