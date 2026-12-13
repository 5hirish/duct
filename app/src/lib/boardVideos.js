/**
 * The videos on a canvas's board that are files on the person's computer
 * (backend `agents/content/v1/video.py`): a card each, never the file.
 */

/** Mirror of `video.kind` in backend agents/tools/video/tools.py. */
export const VideoCard = Object.freeze({
  FILE: "file", // a video Duct cut, in the folder
  CUTS: "cuts", // a recording whose cut list waits in Editor Studio
});

const BOARD_VIDEOS_KEY = "board_videos";

const drawable = (video) => Boolean(video?.id) && Object.values(VideoCard).includes(video.kind);

/** `videos`, newest first, after one VIDEO_ADDED. A recording whose cuts were
 *  proposed again is one frame, with the newest list. */
export function addVideo(videos, { video } = {}) {
  return drawable(video) ? [video, ...videos.filter((v) => v.id !== video.id)] : videos;
}

/** The videos this chat put on its board, newest first. */
export function boardVideos(meta) {
  const kept = meta?.[BOARD_VIDEOS_KEY];
  return Array.isArray(kept) ? kept.filter(drawable).reverse() : [];
}
