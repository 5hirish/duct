/**
 * Two pages of Content Studio that another screen opens by address: one post,
 * and the plan board on its From your work sheet. Held once, because an app
 * may only ask for a page by name (`open_duct`, lib/appHost.js) and the
 * address it gets is written here.
 */

/** The plan board with its From your work sheet open, where Repeat weekly is. */
export const PLAN_FROM_WORK_HREF = "/content?tab=plans&from=work";

/** One post, by its id. */
export const postHref = (postId) => `/content/posts/${encodeURIComponent(postId)}`;
