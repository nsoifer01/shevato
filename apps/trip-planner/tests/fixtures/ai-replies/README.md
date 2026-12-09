# Representative AI replies (hand-written fixtures)

These are NOT captured from a live Claude, ChatGPT or Gemini session. They are
written in the shapes those services commonly produce (prose around a fenced
block, one block per day, an upper-case fence tag, 4-space indentation,
reordered and missing optional fields, Unicode, apostrophes, escaped quotes,
`\n` line breaks and `\u` escapes inside strings), so the importer is tested
against the formats rather than against one tidy example. The expected counts
in `../../agenda-import.test.js` were counted from these files by hand.

| File | Style | Items | Days |
| --- | --- | --- | --- |
| `claude-kyoto.txt` | headed prose, one fenced `tripActions` block, prose after | 9 | 2027-10-21, 2027-10-22 |
| `chatgpt-kyoto.txt` | emoji, a Markdown table, then one fenced bare list per day | 8 | 2027-10-21, 2027-10-22 |
| `gemini-kyoto.txt` | bold headings, `JSON` fence, 4-space indent, long details | 6 | 2027-10-21, 2027-10-22 |
| `fabricated-booking.txt` | a reply claiming bookings, paid prices, codes, place IDs and ratings | 3 | 2027-10-21 |
