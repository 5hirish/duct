import { describe, expect, it } from "vitest";
import { stageOf, validate } from "../artifactFormat";
import { carouselRun, drawnByTemplate, inlinePictures, slidePictureUrls, slideToRun, templateFor } from "../carouselRun";
import { ARTIFACTS } from "../../artifacts/index.gen";

// A post's slides, as Content Studio's agent stores them (backend
// agents/content/schema.py Slide), drawn by the carousel template. What the
// mapping makes must always pass the template's own contract: a run that
// breaks it is not drawn at all.
const CAROUSEL = ARTIFACTS["duct/artifacts/carousel"];
const CDN = "https://media.duct.test/projects/p1/generated";

const SLIDES = [
  { slide_id: "slide-01", kind: "photo", caption_style: "hook", headline: "i did everything right", subtext: "(and it still went wrong)", image_url: `${CDN}/a.png`, image_prompt: "A woman by a window" },
  { slide_id: "slide-02", kind: "photo", caption_style: "cap-pill", headline: "round face? do this", image_prompt: "A round face, side part" },
  { slide_id: "slide-03", kind: "text", headline: "the 3 things\\nnobody tells you", subtext: "save this" },
  { slide_id: "slide-04", kind: "collage", headline: "Which one is you?", items: [
    { label: "Warm", image_url: `${CDN}/w.jpg` }, { label: "Cool", image_prompt: "Silver on a wrist" }, {}, { label: "Deep" }, { label: "a fifth is dropped" },
  ] },
  { slide_id: "slide-05", kind: "before-after", items: [{ label: "Before", image_url: `${CDN}/b.webp` }, { label: "After", marker: "do", image_url: `${CDN}/c.png` }] },
  { slide_id: "slide-06", kind: "editorial", headline: "Linen, again", subtext: "goes with everything", image_url: `${CDN}/e.png` },
];

describe("a post's slides as a run of its carousel template", () => {
  it("maps every kind of slide, and the run passes the template's contract", () => {
    const run = carouselRun(SLIDES);
    expect(validate(CAROUSEL.schema, run)).toEqual([]);
    expect(stageOf(CAROUSEL.manifest, run).length).toBe(6);
    expect(run.slides.map((s) => s.kind)).toEqual(["photo", "photo", "text", "collage", "before-after", "editorial"]);
  });

  it("names each caption style the way the template does", () => {
    const caption = (style) => slideToRun({ kind: "photo", caption_style: style }).caption;
    expect(["hook", "cap-stroke", "cap-pill", "cap-raw", "cap-whisper", "body-neutral", undefined].map(caption)).toEqual([
      "hook", "stroke", "pill", "raw", "whisper", "stroke", "stroke",
    ]);
  });

  it("names each picture as a resource link the host can hand over, and says what it will be until it exists", () => {
    const [first, second] = carouselRun(SLIDES).slides;
    expect(first.media).toEqual({ type: "resource_link", uri: `${CDN}/a.png`, name: "slide-01", mimeType: "image/png" });
    expect(first.pending).toBe("A woman by a window");
    expect(second.media).toBeUndefined();
    expect(second.pending).toBe("A round face, side part");
    const cells = carouselRun(SLIDES).slides[3].cells;
    expect(cells).toHaveLength(4);
    expect(cells[0].media.mimeType).toBe("image/jpeg");
    expect(cells[1]).toEqual({ label: "Cool", pending: "Silver on a wrist" });
    expect(cells[2]).toEqual({});
  });

  it("paints a picture just made from its inline copy, handed over by its url, never carried in the run", () => {
    const inline = "data:image/png;base64,AAAA";
    const slides = [
      { slide_id: "s1", kind: "photo", image_url: `${CDN}/a.png`, _preview_uri: inline },
      { slide_id: "s2", kind: "collage", items: [{ image_url: `${CDN}/b.png`, _preview_uri: inline }, { image_url: `${CDN}/c.png`, _preview_uri: "javascript:x" }] },
    ];
    expect(carouselRun(slides).slides[0].media.uri).toBe(`${CDN}/a.png`);
    expect(JSON.stringify(carouselRun(slides))).not.toContain("base64");
    // Anything else in that field is not a picture and is never used.
    expect(inlinePictures(slides)).toEqual({ [`${CDN}/a.png`]: inline, [`${CDN}/b.png`]: inline });
    // A picture with no stored copy yet is named by its inline one.
    expect(slideToRun({ kind: "photo", _preview_uri: inline }).media.uri).toBe(inline);
  });

  it("gives a before and after the old engine's marks, by place when the agent set none", () => {
    const [before, after] = carouselRun(SLIDES).slides[4].cells;
    expect(before.mark).toEqual({ tone: "dont", text: "✕ DON'T" });
    expect(after.mark).toEqual({ tone: "do", text: "✓ DO" });
  });

  it("reads a line break a model typed as two characters as one, as the old engine does", () => {
    expect(carouselRun(SLIDES).slides[2].headline).toBe("the 3 things\nnobody tells you");
    expect(slideToRun({ kind: "text", headline: "Trap 1:<br>spending the peak.<br/>Stop" }).headline).toBe("Trap 1:\nspending the peak.\nStop");
  });

  it("draws a collage or a before and after with no cells as a photo, as the old engine does", () => {
    expect(slideToRun({ kind: "collage", headline: "x" }).kind).toBe("photo");
    expect(slideToRun({ kind: "before-after", items: [] }).kind).toBe("photo");
    expect(slideToRun({ kind: "something-new" }).kind).toBe("photo");
  });

  it("keeps the longest words an agent writes inside the contract", () => {
    const run = carouselRun([{ slide_id: "x".repeat(90), kind: "photo", headline: "h".repeat(900), subtext: "s".repeat(900), image_prompt: "p".repeat(900) }]);
    expect(validate(CAROUSEL.schema, run)).toEqual([]);
  });

  it("lists the pictures a slide shows, once each", () => {
    expect(slidePictureUrls(SLIDES[0])).toEqual([`${CDN}/a.png`]);
    expect(slidePictureUrls(SLIDES[3])).toEqual([`${CDN}/w.jpg`]);
    expect(slidePictureUrls({ image_url: "a", items: [{ image_url: "a" }, { image_url: "b" }] })).toEqual(["a", "b"]);
    expect(slidePictureUrls({})).toEqual([]);
  });
});

describe("which posts the template draws", () => {
  const post = { carousel_template: "duct/artifacts/carousel@^1", post_type: "slideshow", slides: SLIDES };

  it("draws a new carousel, and leaves an old one, a design slide, a video and a text post to the engine", () => {
    expect(drawnByTemplate(post)).toBe(true);
    expect(drawnByTemplate({ ...post, carousel_template: "" })).toBe(false);
    expect(drawnByTemplate({ ...post, slides: [...SLIDES, { kind: "design", html: "<div></div>" }] })).toBe(false);
    expect(drawnByTemplate({ ...post, post_type: "video" })).toBe(false);
    expect(drawnByTemplate({ ...post, post_type: "text" })).toBe(false);
    expect(drawnByTemplate({ ...post, slides: [] })).toBe(false);
    // What a view shows decides, not only what is stored.
    expect(drawnByTemplate(post, [{ kind: "design" }])).toBe(false);
  });

  it("finds the template in this app's bundle when its version is in the post's range", () => {
    expect(templateFor(post, ARTIFACTS)).toBe(CAROUSEL);
    expect(templateFor({ carousel_template: "duct/artifacts/carousel@^2" }, ARTIFACTS)).toBeNull();
    expect(templateFor({ carousel_template: "duct/artifacts/someone-elses@^1" }, ARTIFACTS)).toBeNull();
    // A layout artifact is not a template a post can be drawn by.
    expect(templateFor({ carousel_template: "duct/artifacts/site-health" }, ARTIFACTS)).toBeNull();
  });
});
