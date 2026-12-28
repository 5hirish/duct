/**
 * The pages of Content Studio that another screen opens by address: one post,
 * to read or to change, and the plans, on their From your work sheet or not.
 * Held once, because an app may only ask for a page by name (`open_duct`,
 * lib/appHost.js) and the address it gets is written here.
 */

/** The content plans, as a list. */
export const PLANS_HREF = "/content?tab=plans";

/** The plan board with its From your work sheet open, where Repeat weekly is. */
export const PLAN_FROM_WORK_HREF = "/content?tab=plans&from=work";

/** One post, by its id. */
export const postHref = (postId) => `/content/posts/${encodeURIComponent(postId)}`;

/** The same post open for changing on Canvas, whatever became of it: a refused post's page is read-only without it. */
export const postToChangeHref = (postId) => `${postHref(postId)}?revise=1`;
