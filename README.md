# FIT to CSV

Convert `.fit` activity files to `.csv`.

## Use the converter

1. Double-click `Open Converter.bat`, or open `index.html` in Chrome or Edge.
2. Drop one or more `.fit` files onto the page.
3. Review the records chart for heart rate, elevation, and pace. Hover the chart to see the local time, activity elapsed time, and values at that point.
4. Download records, laps, pauses, or a session summary as CSV.

The converter runs locally in the browser. Activity files are not uploaded.

## Test a branch locally

Use this when you want the latest copy of a pull request or of `main`. `Open Converter.bat` still opens `index.html` directly and does not need Git or Node.js.

One-time setup:

1. Install [Git for Windows](https://git-scm.com/download/win) and [Node.js](https://nodejs.org/).
2. Clone the repository once:

```bat
git clone https://github.com/KLee-540/fit-to-csv.git
```

3. Open the cloned `fit-to-csv` folder.

Each later test:

1. Double-click `Test Locally.bat`.
2. The script fetches origin, checks out the branch to test, starts `node scripts/serve.mjs`, and opens http://127.0.0.1:8765/.
3. Leave the **FIT to CSV server** window open while you test. Close that window to stop the server.

By default the script checks out `cursor/same-line-hover-8e02`. To test another branch, either change the `BRANCH=` line at the top of `Test Locally.bat`, or run:

```bat
"Test Locally.bat" main
"Test Locally.bat" cursor/some-branch
```

If port 8765 is already in use, the script stops the old process on that port. If it cannot stop that process, it says so and exits.

## Fix cadence lock

1. Switch to **Fix cadence lock**.
2. Drop two FIT recordings of the same activity, such as a watch file and a chest-strap file.
3. Review the sections where heart rate tracks cadence, including doubled running cadence. The file being corrected is always A and the donor file is always B. The charts overlay heart rate, pace, and cadence from both files when those values are present. Hovering the graph shows a right-aligned Time label, with the activity time and elapsed time in parentheses in the data column, then right-aligned labels. Heart rate shows comma-separated A, B values with a space after the comma. Pace, elevation, and cadence show A only. GPS is omitted from the hover. Heart rate and elevation are whole numbers. Elevation follows pace. The hover shows unit labels: bpm, /km, m, and spm. Hover values, including the unit labels, are bold. Labels such as Time, Heart rate, Pace, Elevation, and Cadence stay unbolded. Pace uses `/km` with no space after the value, for example `Pace: 5:23/km`. Heart rate uses one bpm label at the end whenever either heart-rate value is not zero, for example `Heart rate: 0, 142 bpm`. Omit bpm only when both heart-rate values are zero. A single metric that is zero, such as `Elevation: 0`, is shown without its unit label.
4. Change the detection values if needed. Heart-rate difference sections use a more-than threshold and duration. Cadence-lock sections use an at-least duration and one heart-rate threshold. A cadence-lock section is listed and correctable when the median heart-rate difference is at least that threshold. Changing a value recomputes the sections. Defaults are 5 bpm, 10 seconds, 20 seconds, and 5 bpm.
5. Keep or uncheck each suggested replacement from the other file. Uncheck a section to leave its heart rate unchanged.
6. Apply the selected sections and download a corrected records CSV or a corrected FIT file. The FIT download starts from file A and changes only the selected heart-rate values, plus lap and session heart-rate averages that can be recomputed from those records.

A section is offered only when the other file has overlapping heart rate that does not look cadence-locked and differs from the locked values.

If a file records heart rate only every few seconds, the missing samples between two recorded values are placed on the linear line from the previous heart rate to the next heart rate. The original recorded value stays in `heart_rate_bpm`. The filled value is in `heart_rate_filled_bpm`, and `heart_rate_interpolated` marks the guessed samples. Cadence-lock detection still uses only the recorded heart rate.

## What you get

- **Records**: one row per track point, with time, GPS, distance, speed, pace, heart rate, a paused flag, and other sensor fields present in the file. Gaps between recorded heart-rate samples are filled in `heart_rate_filled_bpm`.
- **Laps**: lap splits
- **Pauses**: timer stop/start intervals, with start time, end time, and duration
- **Summary**: session totals such as distance, duration, paused time, ascent, and calories
- **Corrected records**: the same track points after you approve heart-rate replacements, with the original heart rate kept in `heart_rate_original_bpm`
- **Corrected FIT**: file A with the selected heart-rate replacements written back as whole bpm. GPS, cadence, power, altitude, timestamps, events, device info, developer fields, and other messages stay as they were. Lap and session heart-rate averages are updated when those fields are present.

On-screen times show the local clock time as h:mm:ss am/pm. CSV timestamps use local time. Distances are metres, speeds are km/h.

## Notes

Works with FIT files from Garmin, COROS, Strava exports, and other devices that use the FIT format.
