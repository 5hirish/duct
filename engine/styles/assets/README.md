# What the helper draws with: the looks' pictures, and the captions' font

`sky.jpg` is the sky behind the `sky-card` look (1280x720, 21 KB). It is from the maintainer's own
YouTube channel library (Ship with AI), reused here by its author. At render the helper drifts and blurs
it into a 20 second loop (`driftLoop` in `lib/style.mjs`), built once for a folder.

SHA-256 of the committed file:
`a073eb7ae2b933cfb052bec1e4ee3c06fc4c75b734b671e9743d69cb53b97243`

`Inter-SemiBold.ttf` is the font captions are drawn in (420 KB). It is Inter 4.1 by Rasmus Andersson, the
static Semi Bold from `extras/ttf/` in `Inter-4.1.zip`, the release at
https://github.com/rsms/inter/releases/tag/v4.1, unmodified. It is under the SIL Open Font License 1.1,
whose text is `Inter-LICENSE.txt` here and goes into the app's licences folder
(`desktop/scripts/prepare-editor.mjs`). It covers Latin, Cyrillic and Greek; a caption in another script
draws as empty boxes until a font for it is added here.

SHA-256 of the committed file:
`78a843fade9d4612a5567302fb595b56976eb5fcebf4fea5a5912d638bafcde3`

A compiled helper has no folder beside it, so every picture and font here also travels inside the program, as
`../assets.gen.mjs`. After adding or changing one, run `npm --prefix engine run assets` and commit the
result; `test/edit-style.test.js` fails until the two agree. A new file gets a line here saying where
it came from.
