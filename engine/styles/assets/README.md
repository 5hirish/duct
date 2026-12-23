# Pictures the looks are drawn from

`sky.jpg` is the sky behind the `sky-card` look (1280x720, 21 KB). It is from the maintainer's own
YouTube channel library (Ship with AI), reused here by its author. At render the helper drifts and blurs
it into a 20 second loop (`driftLoop` in `lib/style.mjs`), built once for a folder.

SHA-256 of the committed file:
`a073eb7ae2b933cfb052bec1e4ee3c06fc4c75b734b671e9743d69cb53b97243`

A compiled helper has no folder beside it, so every picture here also travels inside the program, as
`../assets.gen.mjs`. After adding or changing one, run `npm --prefix engine run assets` and commit the
result; `test/edit-style.test.js` fails until the two agree. A new picture gets a line here saying where
it came from.
