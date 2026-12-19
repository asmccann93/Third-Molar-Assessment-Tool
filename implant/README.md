# Implant Case Assessment — `/implant/`

**Status: preview, behind sign-in, author only.** Linked from the hub and every
switcher bar as "Implant (preview)", but since 21 September 2026 it sits behind the
same sign-in as AI Notes *and* an allow-list: `middleware.js` lets through only the
initials named in the `IMPLANT_USERS` environment variable (`AM`). Anyone else who
signs in gets a 403 page saying it is not available to them; if `IMPLANT_USERS` is
unset, nobody gets in. It keeps no offline copy while gated. `noindex` and out of the
sitemap. `site-check.js` (check 5, and 3e for the hub worker) enforces all of this.

**Clinical figures confirmed 19 December 2026.** The clinical lead reviewed every
question, score, threshold and piece of advice (v0.2.0-preview), against US and
European guidance where it exists. The record of what each rests on is the
"Evidence basis" tab of the proposal doc; the tool's own advice text carries no
citations. All figures live in `FIGURES` at the top of the script. The tool stays
in preview, behind the gate, until the launch checklist below is done.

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

**Scan viewer screen (19 December 2026, not yet tried on a real scan).** On a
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
synthetic phantoms only. Next: real scans (ToothFairy), then the clinical
lead's comparison against CS 3D Imaging on his own computer.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The assessment. Self-contained, no build step, like ASA. |
| `sw.js` | Network-only while the tool is gated: caches nothing, and deletes the `imp-` caches the earlier offline worker left behind. It must not declare a `CACHE` (site-check refuses one). Give it back its cache only when the gate comes off. |
| `viewer.js` | CBCT viewer core plus dicom-parser and a lossless JPEG decoder, built from `src/`. Loaded only when a scan is opened. |
| `library.js` | The Southern Implants library alone, built from `src/implant-library.js`, for the form's Implant step on any device. CI rebuilds both built files and fails if either differs from what is committed. |
| `src/viewer-core.js` | Source of the viewer core: loads a DICOM series in the browser (a folder of slices, or one multi-frame file; uncompressed or lossless JPEG), cuts planes through it (axial, panoramic along a drawn arch, sections across it), converts image points to millimetres and back, and joins the clinician's canal points into a line. It never reads the scan for the clinician. |
| `src/viewer-ui.js` | Source of the viewer screen: file picking, the three views, arch drawing, ruler, canal trace, grey controls. Talks to the page only through the `scanHost` object the page passes in (site, the boxes it may fill, fill). |
| `src/viewer-deps.js` | The two libraries, imported once for the core and the screen. |
| `src/zip-reader.js` | Reads a zipped export in the page: the central directory from the end, then each entry by `File.slice`, deflated ones through the browser's `DecompressionStream`; ZIP64; every entry checked against its CRC-32. Refuses encrypted, split and damaged archives with a reason. |
| `src/implant-library.js` | Southern Implants lines, models and lengths from the manufacturer's catalogues, and how each is drawn (widest diameter, overall length). |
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
a 1366 x 768 screen.

```
npm install playwright-core@1.66.1 --no-save
CHROME=/path/to/chrome node tests/implant-viewer-browser.mjs [screenshot-folder]
```

## Third-party

`viewer.js` includes [dicom-parser](https://github.com/cornerstonejs/dicomParser)
(MIT licence, © Chris Hafey) and
[jpeg-lossless-decoder-js](https://github.com/rii-mango/JPEGLosslessDecoderJS)
(MIT licence, © RII-UTHSCSA). Their licence banners are kept in the bundle.

The decoder stops a pixel or two early when the image's end marker falls inside
its read-ahead. `padBeforeEnd()` in the viewer core puts fill bits before the
marker so it never does; the tests fail without it.

## Launch checklist

1. ~~Clinical content reviewed and signed off; figures confirmed.~~ Done 19 December 2026.
2. Take `/implant/` out of `RESTRICTED` in `middleware.js` (and out of its matcher, if it is to be public), delete `IMPLANT_USERS`, restore an offline `sw.js` with an `imp-` cache, and put `implant` back in the CI cache-bump loop (with its `viewer.js` rule).
3. Remove the preview banner and the `robots` meta; add the og and twitter tags.
4. Change the switcher label on every page from `Implant (preview)` to `Implant`
   (hub, four tools, AI Notes, 404 and the implant page itself), and drop the
   `Preview` tag from the hub card.
5. Move the entry from `PREVIEW` to `TOOLS` in `site-check.js`; add it to `sitemap.xml`. It is already on the hub; in the CI canary, move it from the must-stay-shut step to the must-stay-open one, and drop the `Sign-in required` tag from the hub card.
6. Scan viewer: opened and measured on real scans (ToothFairy, then the clinical lead's own CS 8100 exports on his computer), and three sites compared against CS 3D Imaging, agreeing within 0.2 mm. Until then the viewer is not to be relied on for any measurement.
