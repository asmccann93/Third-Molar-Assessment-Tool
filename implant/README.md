# Implant Case Assessment — `/implant/`

**Status: its author's own tool, for his own patients (January 2027; a preview, not
for clinical use, until then).** It has a card in the hub's "Sign-in required" section
and sits behind the same sign-in as AI Notes *and* an allow-list: `middleware.js` lets
through only the initials named in the `IMPLANT_USERS` environment variable (`AM`).
Anyone else who signs in gets a 403 page saying it is not available to them; if
`IMPLANT_USERS` is unset, nobody gets in. It keeps no offline copy while gated.
`noindex` and out of the sitemap. `site-check.js` (check 5, and 3e for the hub worker)
enforces all of this.

**The scan viewer is not to be planned from yet.** `VIEWER_CHECKED`, at the top of the
script, is empty until the clinical lead has measured three sites on scans of his own in
the viewer and in CS 3D Imaging and they agree within 0.2 mm; then it is the date. While
it is empty the page says so at the top, on the opening page and beside the button that
opens the viewer, and a plan or a letter with anything from the viewer in it begins with
a line saying to confirm it in CS 3D Imaging or Romexis.

**Clinical figures confirmed 19 December 2026**, and those added on 20 December
for the plan around the implant the same day. The clinical lead reviewed every
question, score, threshold and piece of advice (v0.2.0-preview), against US and
European guidance where it exists. The record of what each rests on is the
"Evidence basis" tab of the proposal doc; the tool's own advice text carries no
citations. All figures live in `FIGURES` at the top of the script.

**Two ratings, ITI SAC structure (v0.3.0-preview, 19 December 2026).** The case
gets a surgical and a prosthodontic rating, each Straightforward, Advanced or
Complex, following the ITI SAC Classification (2nd edition) as far as the ITI
has published it openly: factors grouped general, surgical or prosthodontic
(`GROUP`; general factors count in both), and a site in the aesthetic zone at
least Advanced unless the smile line is low. The ITI's normative class tables
are not published openly, so the points within each rating are the tool's own,
and every output says so (`SAC_NOTE`). The plan page also builds a referral
letter, with blank lines for the recipient and patient details.

**What fits, and the library on the form.** On Bone and space and on the
Implant step, a line under the measurements gives the widest diameter and
longest length the clearances allow (`whatFits`: the same figures as the
checks, rounded down to 0.1 mm, so a size it shows always passes). The Implant
step offers the Southern Implants library (`library.js`, built from
`src/implant-library.js`, the viewer's own list), offering only the models and
lengths that pass every size check, each at its widest diameter and overall
length; the checks on the chosen or typed size show under the boxes as it is
typed. The plan, the copied text and the letter name a library implant while
its size stands, and mark each measurement the scan viewer's ruler put in the
form and that has not been changed since ("measured on the scan in this tool").

**The plan around the implant (20 December 2026; figures confirmed by the
clinical lead the same day).** None of it adds points. One rule changes a
rating: planned grafting lifts the surgical rating to at least Advanced when
the graft goes in with the implant (guided bone regeneration, or a sinus
floor elevation with the implant), and to at least Complex when a graft heals
first or the grafting is vertical (`graftFloor`). It is the tool's own rule,
not the ITI's, and the plan says so. And immediate placement with immediate
loading (Type 1A) lifts the surgical rating to at least Complex, as the ITI
consensus of 2023 classes it under the SAC Classification (2nd edition).
- *When the implant goes in.* With the tooth still present, the Site step asks
  when: at the extraction (immediate, ITI Type 1), 4 to 8 weeks (Type 2), 12 to
  16 weeks (Type 3), or 6 months or more (Type 4). The points the healing
  question gave a tooth still present (2) now go to immediate placement, and
  early placement scores 1, as a recently extracted site does.
- *Immediate placement.* While the implant may go in at the extraction, Bone
  and space asks the ITI criteria (consensus 2023): socket walls intact, facial
  wall at least 1.0 mm, bone beyond the socket at least 3.0 mm, a gap of at
  least 2.0 mm to the facial wall, no acute infection or sinus tract (chronic
  periapical infection that can be cleaned out passes), the correct 3D position
  within the alveolar envelope, and thick soft tissue (the phenotype from the
  Site step). The ruler can fill the three measurements. A box under them
  counts the criteria as they are entered; the plan lists each met, not met or
  not recorded, with risk-then-action advice for each one not met, and notes
  that the criteria were set for 15 to 25.
- *Bone augmentation.* At an upper posterior site with the bone height
  measured, the sinus floor elevation the figures point to: transcrestal with
  the implant at the same time for up to 4.0 mm of gain from at least 5.0 mm of
  bone; otherwise a lateral window, with the implant at the same time from 4.0
  mm of bone, staged below it (the implant 6 to 8 months later); from 6.0 mm, a
  short implant in place of the lift. A new Bone and space question records
  the defect (Benic and Hämmerle's classes, in plain words), from which the
  plan gives the usual grafting approach: guided bone regeneration at the same
  time for a dehiscence, staged ridge augmentation (implant 6 to 9 months
  later) for a ridge too narrow or too low. A failed bone width check with no
  defect recorded is pointed out.
- *Timeline.* The visits in order, from the healing stage, the placement
  type, any graft that has to heal first (which makes the placement late, and
  says so) and the planned loading (immediate, early or conventional, an
  optional question on the Implant step), with the ITI's documentation level
  for the combination (the 2026 update of the evidence review behind the
  ITI classification, Gallucci et al.; the 2018 consensus rated 1A, 4A, 2-3A
  and 2-3B lower). Immediate loading carries its
  conditions (torque over 35 Ncm or ISQ over 70, no occlusal contact, no
  parafunction: the ITI's decision tree for single anterior teeth, 2023); immediate or early loading is flagged with bruxism,
  substantial augmentation, or poorly controlled diabetes, immunosuppression or
  heavy smoking. A late placement after extraction suggests ridge preservation.
- *Letter.* The reason for referral is filled in from the plan (immediate
  placement, the sinus floor elevation, the graft), with a line left for more.

**Images, angles and the crown axis, in the viewer (20 December 2026).**
- *Add to plan* (toolbar: Axial, Cross-section, Panoramic) hands the view, as
  drawn with its overlays, to the form as a JPEG, captioned with the site, the
  view and position, each implant on it with its size and angle, and any ruler
  reading. Up to 8. They show on the plan with a Remove button, print with the
  plan and with the letter, and are counted in the copied text. They are held
  in the page only: written into the images after each render (never into the
  page's HTML), never uploaded or stored, and cleared with the site and by
  Start again. The CSP already allows `data:` images.
- *Angle.* The ruler measures an angle as well as a distance: three points on
  the cross-section or axial view, the corner in the middle, draggable. Not on
  the panoramic, which is unrolled from a curve. An angle never fills a box.
- *Implant axes.* Each pair of implants shows the angle between their long
  axes beside their gap, with no threshold.
- *Crown axis and Co-Axis.* For the implant being edited, two points along the
  crown's long axis on its cross-section; the panel gives the buccolingual
  angle between them, where a straight implant's screw access comes out, what
  the chosen implant's own Co-Axis angle leaves (with it turned palatally or
  lingually), and what each Co-Axis angle in the library (12, 24, 36°, by line)
  would leave, with the nearest. The screw channel line is drawn up from the
  platform. A crown axis marked more than 2 mm along the arch from the implant
  is not compared.
- *Planned on the scan.* While a scan is open, the plan, the copied text and
  the letter list each placed implant (size, angle from upright, crown axis)
  and each pair (gap and angle). The form reads it from the viewer
  (`planSummary()`) each time it draws or copies the plan, so it can never be
  out of date; closing the scan takes it off the plan.

**Plan.** The two ratings are coloured tiles (green, amber, red by band);
findings give their points in words. A failed check links to the implant box
and to the measurement; each item not recorded links to its question, and a
check not made to the figure it lacked. The step bar shows how many of each
section's questions are left (measurements, which may be blank, are not
counted), or a tick. Short answers sit side by side on wider screens. The
viewer's "Keys" button, or ?, lists the mouse actions and keys.

**Tooth chart.** The site is chosen on a drawing of both arches seen from
above, as if looking into the open mouth (patient's right on the left), each
tooth drawn to its own shape and typical size and set along the arch by its
width; aesthetic-zone teeth are marked, third molars drawn faded and not
offered; the list stays beneath. A tap goes through the list, so a change of
tooth clears the old site's answers the same way. What takes a tap is a box
inside each tooth, sized so no two overlap: Chrome on a touchscreen nudges a
tap towards the target whose box best covers the finger, and with the rotated
outlines as targets it sent taps on molars to their neighbours. A mouse, never
nudged, can click anywhere on the drawn tooth. Keyboard: one Tab stop, arrows
move along and between the arches, Enter or Space chooses; moving never
chooses. The Chrome suite taps the middle of every tooth on a 360 px phone.

**Scan viewer screen (19 December 2026; tried on real scans 2 January 2027, see Tests).** On a
computer, the Bone and space step offers "Measure on the scan". It loads
`viewer.js` and opens a full-screen viewer over the form: the clinician chooses
the CBCT export (folder, zip of it, or single file; or drops the folder or zip
on the viewer), draws the arch on an axial slice, and
gets a panoramic and cross-sections cut along it (buccal on the left, flagged
for checking when the arch is too straight to tell). A ruler measures between
two clicked points on any one view, as a straight line in the patient (the
cross-section zooms to 4×, by mouse wheel about the cursor or by buttons, and
re-cuts finer as it does; a measurement on it survives the zoom), and its
reading can be put into any of the site's measurement boxes; the boxes stay
editable. The canal can be traced by clicking its centre on cross-sections; the
line between the points is drawn as an estimate and is never measured to. The
planned implant can be placed (platform by one click on the section or the
panoramic, angle by a second click below it), at the size in the form's own
diameter and length boxes, which the panel also edits. It is drawn on all
three views with the plan's clearances dashed round it: wall clearance on the
section (2.0 mm in the aesthetic zone), tooth clearance on the panoramic, and
the vital clearance beyond the apex where the limit is the canal. The drawing
measures nothing; the clinician checks it with the ruler. More than one
implant can be placed: implant 1 is the form's (its size is the form's boxes),
the others keep their own size, and every pair's closest approach is checked
against `FIGURES.implantGap` (3.0 mm, Tarnow et al. 2000), flagged in the panel
and drawn as a red line on the panoramic and axial views when short. The
closest approach is taken anywhere along the two implants, with their ends
rounded, so it is never more than the true gap (stricter than Tarnow's shoulder
measure). Sizes can come from a Southern Implants library (`src/implant-library.js`:
Deep Conical (DCT, DCC, DCR and their Co-Axis), Deep Conical INVERTA, External
Hex, External Hex Co-Axis and MAX, read from CAT-2042-13, CAT-2069-05 and
CAT-2020-12), each drawn at its widest diameter (the larger of the catalogue's
major diameter and platform width) and overall length. Whatever the current
mode placed can be dragged to adjust it: arch points (each keeps its own
height; the panoramic and section are recut on letting go), the ends of a
measurement, canal points on their own section, and the active implant's
platform and apex on the section (the apex within the same 45° of upright) or
its platform along the arch on the panoramic (keeping its place across the
ridge). A drag never also counts as a click. The modes are numbered in
working order (arch, canal, ruler, implants) and tick when done. The mouse
wheel moves the slice over the axial view and the section along the arch over
the panoramic (it zooms over the section); choosing an implant brings up its
section. "Bone" and "Soft tissue" grey presets are set from the scan's own grey
values (two Otsu thresholds: air from tissue, soft tissue from bone), since
CBCT values are not calibrated Hounsfield units. The browser's Back closes the
viewer, keeping the scan; on the form, Back and Forward move between steps,
and the step bar's chips jump to any step. The
scan is read in the page and nothing of it leaves it: no file or folder name is
shown, and closing the scan or starting again drops it. Proved so far on
synthetic phantoms in the tests, and on two real scans by hand. Next: the clinical
lead's comparison against CS 3D Imaging on his own computer.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The assessment. Self-contained, no build step, like ASA. |
| `sw.js` | Network-only while the tool is gated: caches nothing, and deletes the `imp-` caches the earlier offline worker left behind. It must not declare a `CACHE` (site-check refuses one). Give it back its cache only when the gate comes off. |
| `viewer.js` | CBCT viewer core plus dicom-parser and a lossless JPEG decoder, built from `src/`. Loaded only when a scan is opened. |
| `library.js` | The Southern Implants library alone, built from `src/implant-library.js`, for the form's Implant step on any device. CI rebuilds both built files and fails if either differs from what is committed. |
| `src/viewer-core.js` | Source of the viewer core: loads a DICOM series in the browser (a folder of slices, or one multi-frame file; uncompressed or lossless JPEG), cuts planes through it (axial, panoramic along a drawn arch, sections across it), converts image points to millimetres and back, and joins the clinician's canal points into a line. It never reads the scan for the clinician. |
| `src/viewer-ui.js` | Source of the viewer screen: file picking, the three views, arch drawing, ruler (distance or angle), canal trace, implants, crown axis, grey controls, images for the plan. Talks to the page only through the `scanHost` object the page passes in (site, the boxes it may fill, fill, the form's implant and its library name, clearances, addImage), and gives the page `planSummary()`. |
| `src/viewer-deps.js` | The two libraries, imported once for the core and the screen. |
| `src/zip-reader.js` | Reads a zipped export in the page: the central directory from the end, then each entry by `File.slice`, deflated ones through the browser's `DecompressionStream`; ZIP64; every entry checked against its CRC-32. Refuses encrypted, split and damaged archives with a reason. |
| `src/implant-library.js` | Southern Implants lines, models and lengths from the manufacturer's catalogues, and how each is drawn (widest diameter, overall length); `coAxisOptions()` lists the Co-Axis angles and the lines that carry each. |
| `src/viewer-entry.js` | Build entry. Build both files with esbuild 0.28.2: `npx esbuild implant/src/viewer-entry.js --bundle --format=esm --platform=browser --minify --legal-comments=inline --outfile=implant/viewer.js`, and the same for `src/implant-library.js` to `implant/library.js`. |

## Building `viewer.js`

```
npm install dicom-parser@1.8.21 jpeg-lossless-decoder-js@2.1.2 esbuild --no-save
npx esbuild implant/src/viewer-entry.js --bundle --format=esm --platform=browser \
  --minify --legal-comments=inline --outfile=implant/viewer.js
```

Then run `node tests/implant.mjs` and the Chrome check below. (While the tool
is gated, `sw.js` caches nothing, so there is no cache to bump.)

## Tests

`tests/implant.mjs` covers the assessment logic and the page in jsdom. It also
builds a synthetic CBCT phantom with known geometry and measures it through
`viewer.js`: a 7.0 mm ridge at 30° to the scanner axes and a canal 13.5 mm
below the crest. The same phantom is also written as one multi-frame file,
uncompressed and as lossless JPEG (by an encoder in the test, written from
T.81), laid out as the Carestream CS 8100 3D exports. A second, curved
phantom (`tests/phantom.mjs`: a 7.0 mm ridge round a 20 mm arch, a canal 1.0 mm
lingual of its middle) proves the planning views: the arch through five clicks,
sections square to it with buccal on the left, ridge width and crest-to-canal
height read through them, the panoramic's pixel-to-millimetre mapping, and the
canal line between clicked points. No scan of any person is used or needed.

`tests/implant-viewer-browser.mjs` works the viewer screen in Chrome (CI runs it
on the runner's Chrome): the page served with the tool's real headers and CSP,
the curved phantom chosen through the page's own file picker, the arch drawn by
clicks, the ridge and the bone over the canal measured with the ruler and put
into the form, the canal traced. It fails if, once the scan is chosen, the page
makes any request other than for the site's own font files, if anything
identifying from the files reaches the screen, or if the three views do not fit
a 1366 x 768 screen. It also measures a right angle on the phantom and drags
it to 45°, marks a crown axis 16.7° off an upright implant and checks the
Co-Axis text, reads the angle between two implants, and adds views to the plan,
checking their captions and that no request is made.

`tests/implant.mjs` covers the plan around the implant: each immediate
placement criterion at its limit and just under it, each sinus floor elevation
threshold, the grafting approaches, the timeline's placement types, healing
times and ITI documentation levels, the loading cautions, the letter's reason
for referral, and the images (accepted only as page-held images, at most 8,
cleared with the site). `tests/implant-fuzz.mjs` drives the form at random and
checks, among other things, that the step bar's counts match the questions the
plan lists as not recorded.

```
npm install playwright-core@1.66.1 --no-save
CHROME=/path/to/chrome node tests/implant-viewer-browser.mjs [screenshot-folder]
```

**Real scans, 2 January 2027 (not in the repo).** Two scans of real people that are free
to use, from the sample data of 3D Slicer: `DZ-CBCT` (0.25 mm voxels, both jaws, tilted 5
to 6 degrees in the scanner) and `PreDentalSurgery` (0.5 mm, another machine). Each was
written out as DICOM by pydicom, and the first also as one multi-frame file, uncompressed
and as lossless JPEG by GDCM: the three forms CS 3D Imaging exports. All opened, the
largest (667 x 667 x 433) in 2 seconds. On each an arch was drawn and the ridge measured
with the ruler, buccal to lingual at three heights and crest to lower border, and each
reading was worked out again from the original file by SimpleITK, with none of this code:
69 readings, the largest difference 0.11 mm, all within 0.2 mm. What that does not show is
that a file from the clinical lead's own CS 8100 is read the same way, which is what his
comparison is for.

## Third-party

`viewer.js` includes [dicom-parser](https://github.com/cornerstonejs/dicomParser)
(MIT licence, © Chris Hafey) and
[jpeg-lossless-decoder-js](https://github.com/rii-mango/JPEGLosslessDecoderJS)
(MIT licence, © RII-UTHSCSA). Their licence banners are kept in the bundle.

The decoder stops a pixel or two early when the image's end marker falls inside
its read-ahead. `padBeforeEnd()` in the viewer core puts fill bits before the
marker so it never does; the tests fail without it.

## What is left, and what opening it to others would take

For its author's own use:

1. ~~Clinical content reviewed and signed off; figures confirmed.~~ Done 19 December 2026, and for
   those added on 20 December the same day: the immediate placement criteria, the sinus floor
   elevation and grafting thresholds and healing times, the placement and loading intervals, the
   documentation levels, and the loading cautions (`FIGURES.immediate` to `FIGURES.gbrStagedMonths`,
   `IMMEDIATE`, `GBR`, `ITI_DOC`).
2. ~~Scan viewer opened and measured on real scans.~~ Done 2 January 2027 (Tests, above).
3. Three sites on his own CS 8100 exports, measured in the viewer and in CS 3D Imaging, agreeing within
   0.2 mm. Then put the date in `VIEWER_CHECKED`. Nothing else has to change.
4. His record of it as a device made in-house: what it is for, why, how it was tested, what could go
   wrong, and how problems are logged.

For other dentists, which is a different thing and not planned. The MHRA's guidance on software says
that it is most likely a medical device if it is meant to influence treatment, and gives the size of an
implant as an example. Its exemption for a health institution's own devices (December 2025, updated
January 2026) holds only while the device is used on the premises of whoever made it and goes to no
other legal entity. So before the gate comes off: a settled view of whether it is a device, and if it
is, registration and a UKCA or CE mark. Only then the mechanics: take `/implant/` out of `RESTRICTED`
in `middleware.js` and out of its matcher, delete `IMPLANT_USERS`, give `sw.js` back an `imp-` cache
and the CI cache-bump loop its `implant` entry, drop the `robots` meta, add the og and twitter tags,
move the entry from `AUTHORS_OWN` to `TOOLS` in `site-check.js`, add it to `sitemap.xml`, move its card
out of "Sign-in required", and move it from the must-stay-shut step of the canary to the
must-stay-open one.
