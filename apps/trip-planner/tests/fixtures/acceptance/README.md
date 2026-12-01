# Acceptance files for "Add the AI's reply"

Files for the owner's own acceptance test on the Japan + Thailand 2027 trip.
Each one is validated by the importer the app ships, in
`../../acceptance-files.test.mjs`. They are hand-written parser-compatibility
fixtures, NOT replies captured from Claude, ChatGPT or Gemini, except
`owner-agenda-one-day-per-stop.json` (below).

| File | What it is | Imports as |
| --- | --- | --- |
| `kyoto-2027-01-14-15.json` | the clean JSON payload, nothing else | 19 items: 10 on 2027-01-14, 9 on 2027-01-15 |
| `kyoto-2027-01-14-15-reply.txt` | the same JSON, byte for byte, inside AI-style prose and a fence | the same 19 items |
| `japan-thailand-40-days.json` | a complete agenda for every day 2026-12-29 to 2027-02-06, around the trip's real cities and flights | 147 items over 40 days, nothing held |
| `owner-agenda-one-day-per-stop.json` | the JSON the owner pasted into "Bring the reply back" on 2026-11-30, verbatim (an AI's one-day-per-stop agenda, Tokyo to Phuket); the input of the 216 km / 607 km report, read by `../../agenda-geo-regression.test.mjs` and the agenda-import e2e | 43 items over 8 days; against the 60-item copy, 42 new and 1 possible duplicate (Phra Nang Cave Beach is already in that copy at an overlapping time) |
| `copy-for-any-ai-prompt.txt` | exactly what "Copy for any AI" copies for Jan 14 on the sanitized fixture trip (your real trip gives the same text with your own trip JSON in it) | not an import; a test keeps it identical to the app |

Against the sanitized 60-item copy of the trip, the Kyoto file takes the trip
from 60 items to 79 and the 40-day file from 60 to 207.
