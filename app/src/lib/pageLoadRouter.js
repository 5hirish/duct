/**
 * `useRouter()`'s two moves, as real page loads.
 *
 * For the pages whose address is a secret (an invitation, a shared audit, a
 * public share link).
 * They are served with a policy that lets the browser talk to nobody but us
 * (next.config.mjs), and a client-side move would carry that policy into the
 * app, where a project's icon or a chart may come from elsewhere. Leaving by a
 * page load leaves it behind.
 */
export const pageLoadRouter = Object.freeze({
  push: (path) => window.location.assign(path),
  replace: (path) => window.location.replace(path),
});
