# The morning report

Builds the [report site](https://tushxrtxndon.github.io/redeye/) from the nights in `runs/`, and from the
receipts in `docs/receipts/` for what was checked after a night. It reads nothing else.

    npm run nightdesk    # writes site/

Each red pull request is a plane. The night runs again from its log, in 20 seconds unless you ask for more: repaired ones end at the
gates, those that are not at fault in the holding stack, and those that need a person in front. When Redeye was killed, the lights of
the field go out. It plays once by itself when you open the page at the top; a click, a key, a touch or a scroll ends that. With
reduced motion it waits for the button.

The button "Take the 90 second tour", or `#tour` in the address, leads through the page in up to five stops. The build writes them from the record,
and a stop that the night has nothing for is left out. `npm run art` draws the pictures of the README into `docs/art/`.

The tower has a radio. Each of its lines comes from an event in the log or in the diary of the watchman, and says no more than the
record shows. The quick show has time only for the most telling ones; the last ten stand on the page as text.

- Every number is counted from the record. What the record does not have reads "not checked".
- Above the picture stands the briefing: what the night came to, and one link for each thing that waits for a person. What is zero has no
  line. A fix is in doubt when a person calls it wrong or unsure, or when SonarQube had asked for more tested lines and the last try added
  no test.
- With a recording, the briefing has a button for the announcement, and a line of it as a quote when that was really said. It is the same
  player as in the section below, and nothing loads before a click when the recording says how long it is.
- When one repair is the one to start with and another one is in doubt, their tickets stand side by side above the boarding passes.
- Under the picture stands what a reader should know before trusting the page. A person who has read the drafts writes
  `runs/<runId>-review.json`: `{ "by": "…", "at": "2026-12-23T08:00:00Z", "drafts": [{ "number": 32, "verdict": "right", "note": "…" }] }`.
  The verdict is `right`, `wrong` or `unsure`. The page shows verdicts and notes, but not the name. A file with a mistake in it counts as
  no review, and the build says what is wrong.
- What `npm run examples` showed after the night stands in the card of its pull request, dated and apart, and behind the doubt in the
  briefing. It changes no number of the night and ends no doubt. A receipt `docs/receipts/examples-*.json` counts only for a fix with the
  same repository, pull request, draft and full commit. Any other, or a damaged one, is left out, and the build says so.
- The front page is the longest finished watch. A later, shorter one gets a page of its own.
- `npm run say -- <runId>` reads `runs/<runId>-handover.txt` aloud into `runs/<runId>-handover.wav` when the night itself did not. It never
  replaces a recording. The page then says that a computer read it, after the night.
- A better recording, `runs/<runId>-handover.mp3`, goes before the `.wav`, and the page tells its length and its AI voice when
  `runs/<runId>-handover-voice.json` has them: `{ "seconds": 30.5, "reader": "Kokoro", "madeAt": "2026-12-23" }`.
- `share.png`, 1200 by 630, is the picture that goes with a link to the front page. It is taken from the real night by hand, so take a new
  one when another night gets the front page. Without the file the page names no picture, and a sample never has one.
- The fuel in the black box adds up what Tirion estimated for each run of a model. When one amount is missing it reads "not recorded".
- The page is short: the sample of the long night has at most 900 words before anything is opened, without the section "Take the report your way", which has a limit of its own. Tests count both. The proof is in the black box, one folded part
  with the board, the records, every flight, the log and the files. A link into it opens it. On paper it stays folded unless it was open,
  and so does everything that is folded within another fold.
- Every night has other forms too: `mail/<runId>.eml` to open as a draft, `comic/<runId>.svg` and the dashboard `board/<runId>.html`, which fits a
  screen of 1366 by 768 and one sheet of A4. The section "Take the report your way" leads to them. The build sends nothing.
- The story of the night is a flight whose first repair was refused and whose next one was accepted. A night without one has no story.
- No script or style is inline, and nothing is loaded from another server. Text from a pull request is never more than text.
- Without JavaScript, on paper and for screen readers the page says the same.

The typeface is [B612](fonts/OFL.txt), which was made for the screens of aircraft cockpits.
