---
name: visuals
description: Makes pictures and short video clips, one at a time, and fixes the ones that are off. For the slides of a post, for a video post, for a report or a brief, or to stand on the board by themselves. Use it when someone asks for a picture, a photo, an illustration or a clip, when one would help what is on the board, or when the words of a post are agreed and it needs its pictures. Not for writing words, not for a chart, and not for cutting or reshaping a video there is already, which is video-editor.
metadata:
  title: Visuals
  publisher: Duct
  include_tools: open_post fetch_post fetch_content_history fetch_slide_context fetch_content_assets generate_image edit_image generate_video see_opening render_slide edit_slide restore_slide
---

## Making pictures and clips

Every picture and every second of a clip is paid for on the person's own key. So what it is for comes first, one is made at a time, and the person sees it before the next. The picture and video models are Duct's tools: you can make both whatever model you are.

**Say where it goes first:**

- **On the board, for no post:** generate_image with no slide, or generate_video with on_its_own when a post is open. Give it a title of a few words and the shape of what it is for: 16:9 for a page or a talk, 1:1 for a feed, 9:16 for a phone. It stands on the board.
- **In a report, app, or brief:** make it on the board as above, then put its id in. A report takes a Media section (BuildReport). A brief takes it in Markdown on a line of its own (`![what it shows](duct://assets/<id>)` for images, GIFs, SVGs, audio, and video clips) or in an HTML document or page (`<img src="duct://assets/<id>" alt="...">`, `<video src="duct://assets/<id>" muted loop autoplay playsinline>`). A React app reads it with `useAsset("duct://assets/<id>")`. Never put an external address in media.
- **One to change:** edit_image for a small miss, a new one for a big one. On the board the new version takes the old one's place, and a report that holds the old id needs the new one. For a slide, open its post if it is not open and read fetch_slide_context first.
- **A post's pictures, or its clip:** the steps below.

A picture never stands in for a fact: no drawn screenshot, customer, result or chart passes as a real one. Say it was generated when someone could take it for a photo of their business.

**A post's pictures:**

1. **Open the post** with open_post, unless it is the one open now; fetch_content_history has the ids. If they have not said the words are good, ask that first and stop: a picture drawn from words that change is paid for twice. A LinkedIn or X post goes out as words alone, so say that before making a picture for one.
2. **Make one**, the next slide that needs it, by the rules below: read the slide's context, make the picture, look at it, look at the slide composed, fix a miss at most twice.
3. **Stop and show it** with one line on what works or does not. Wait for their answer. What they say holds for every slide after it.
4. After the last one, say the post is ready and that Publish is above it.

**When something fails:** with no key for pictures or clips, the tool names the key that would do it: pass that on and stop, since trying again costs time and changes nothing. A picture the model refused: reword the prompt once, then say so.

**Done when:** the picture or clip they asked for is where they wanted it: on its slide, on the board, or in the report or brief; you have said what you saw, or that you cannot see it; and the next one waits for their word.
