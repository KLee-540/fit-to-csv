# FIT to CSV

Convert `.fit` activity files to `.csv`.

## Use the converter

1. Double-click `Open Converter.bat`, or open `index.html` in Chrome or Edge.
2. Drop one or more `.fit` files onto the page.
3. Review the records chart for heart rate, elevation, and pace. Hover the chart to see the local time and values at that point.
4. Download records, laps, pauses, or a session summary as CSV.

The converter runs locally in the browser. Activity files are not uploaded.

## Fix cadence lock

1. Switch to **Fix cadence lock**.
2. Drop two FIT recordings of the same activity, such as a watch file and a chest-strap file.
3. Review the sections where heart rate tracks cadence, including doubled running cadence.
4. Keep or uncheck each suggested replacement from the other file.
5. Apply the selected sections and download a corrected records CSV.

A section is offered only when the other file has overlapping heart rate that does not look cadence-locked and differs from the locked values.

## What you get

- **Records**: one row per track point, with time, GPS, distance, speed, pace, heart rate, a paused flag, and other sensor fields present in the file
- **Laps**: lap splits
- **Pauses**: timer stop/start intervals, with start time, end time, and duration
- **Summary**: session totals such as distance, duration, paused time, ascent, and calories
- **Corrected records**: the same track points after you approve heart-rate replacements, with the original heart rate kept in `heart_rate_original_bpm`

On-screen times are shown in local time. CSV timestamps can be exported in local time or UTC. Distances are metres, speeds are km/h.

## Notes

Works with FIT files from Garmin, COROS, Strava exports, and other devices that use the FIT format.
