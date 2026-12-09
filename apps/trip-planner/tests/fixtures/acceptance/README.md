# Acceptance files for "Add the AI's reply"

SYNTHETIC DATA. Every file here belongs to an invented Japan + Thailand trip
(`../japan-thailand-2027.json`): the hotel names, dates, prices and ids are made
up, and only public places (cities, landmarks, restaurants) are real so the
geography tests keep their meaning. No real itinerary, booking or home location
belongs in this folder: `tests/static/private-data-guard.test.mjs` requires the
word "synthetic" in every file here and refuses tracked Trip Planner exports.

Each file is validated by the importer the app ships, in
`../../acceptance-files.test.mjs`. They are hand-written parser-compatibility
fixtures, NOT replies captured from Claude, ChatGPT or Gemini.
`owner-agenda-one-day-per-stop.json` keeps the shape of an AI agenda an owner
pasted on 2026-11-30, with its hotels and dates replaced by the synthetic trip's.

| File | What it is | Imports as |
| --- | --- | --- |
| `kyoto-2027-10-21-22.json` | the clean JSON payload, nothing else | 19 items: 10 on 2027-10-21, 9 on 2027-10-22 |
| `kyoto-2027-10-21-22-reply.txt` | the same JSON, byte for byte, inside AI-style prose and a fence | the same 19 items |
| `japan-thailand-40-days.json` | a complete agenda for every day 2027-10-05 to 2027-11-13, around the synthetic trip's cities and flights | 147 items over 40 days, nothing held |
| `owner-agenda-one-day-per-stop.json` | an AI's one-day-per-stop agenda, Tokyo to Phuket; the input of the 216 km / 607 km report, read by `../../agenda-geo-regression.test.mjs` and the agenda-import e2e | 43 items over 8 days; against the 60-item trip, 42 new and 1 possible duplicate (Phra Nang Cave Beach is already in that trip at an overlapping time) |
| `copy-for-any-ai-prompt.txt` | exactly what "Copy for any AI" copies for Oct 21 on the synthetic fixture trip | not an import; a test keeps it identical to the app |

Against the synthetic 60-item trip, the Kyoto file takes the trip from 60 items
to 79 and the 40-day file from 60 to 207.
