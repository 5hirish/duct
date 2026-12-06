# Official publishing, scheduling and insights APIs: LinkedIn members, LinkedIn Pages, Reddit (as read 5 December 2026)

Source key. `LL` = `https://learn.microsoft.com/en-us/linkedin`; `CM` = `LL/marketing/community-management`. All `LL/marketing/...` pages were read at `?view=li-lms-2026-11` (latest version offered; no 2026-12 view exists). Reddit provenance tags: **[direct]** page fetched and read; **[snippet]** official support.reddithelp.com page that returned HTTP 403 to every fetch, content known only from search-index excerpts of that page; **[archived]** official Reddit wiki on GitHub, read-only since 9 Nov 2017; **[devvit-docs]** file in `https://github.com/reddit/devvit-docs` (the source of developers.reddit.com/docs; developers.reddit.com itself was not loaded).

---

## A. LinkedIn member profiles

**1. Auth**
- Flow: OAuth 2.0 authorization code (3-legged). `GET https://www.linkedin.com/oauth/v2/authorization` (`response_type=code`, `client_id`, `redirect_uri`, `state`, `scope` space-delimited), then `POST https://www.linkedin.com/oauth/v2/accessToken` (`grant_type=authorization_code`, `application/x-www-form-urlencoded`). Authorization code has a "30-minute lifespan". Source: LL/shared/authentication/authorization-code-flow
- Scopes: post as member `w_member_social`; comment/react as member `w_member_social_feed`; member post analytics `r_member_postAnalytics`; member follower analytics `r_member_profileAnalytics`; identity `r_basicprofile` (Community Management API) or `openid profile email` (Sign in with LinkedIn using OpenID Connect). Reading a member's own posts needs `r_member_social`, which is "a **closed** permission. We're not accepting access requests at this time due to resource constraints." Source: LL/marketing/increasing-access; CM/shares/posts-api; CM/community-management-overview (FAQ)
- There is no "list of accounts" scope for members: one token = one member.
- Access token: "Currently, all access tokens are issued with a 60-day lifespan." Token response fields: `access_token`, `expires_in`, `refresh_token`, `refresh_token_expires_in`, `scope`. Tokens are about 500 characters; plan for 1,000. Source: LL/shared/authentication/authorization-code-flow
- Refresh token: "Programmatic refresh tokens are available for a limited set of partners." "LinkedIn supports programmatic refresh tokens for all approved Marketing Developer Platform (MDP) partners." "By default, access tokens are valid for 60 days and programmatic refresh tokens are valid for a year." The refresh token lifetime does not reset on use: it is fixed at 365 days from the member's authorization, after which the member must reauthorize. Refresh call: same token endpoint with `grant_type=refresh_token`. Source: LL/shared/authentication/programmatic-refresh-tokens
- Without refresh tokens: rerun the authorization flow; the consent screen is skipped only if the member is still logged in to LinkedIn and the current token has not expired. Source: LL/shared/authentication/authorization-code-flow
- Forces re-consent: "If the `scope` permissions are changed in your app, your users must re-authenticate"; "If you request a different scope than the previously granted scope, all the previous access tokens are invalidated."; member revokes the app in privacy settings (401 "The token has been revoked"); refresh token reaching day 365; "LinkedIn reserves the right to revoke Refresh Tokens or Access Tokens at any time". Source: same two pages; LL/shared/api-guide/concepts/error-handling
- Token check: `POST https://www.linkedin.com/oauth/v2/introspectToken` (`client_id`, `client_secret`, `token`) returns `active`, `status` (`active` | `expired` | `revoked`), `scope`, `expires_at`, `authorized_at`, `auth_type`. Source: LL/shared/authentication/token-introspection

**2. Access gates**
- Open, no review: product "Share on LinkedIn" grants `w_member_social`; product "Sign in with LinkedIn using OpenID Connect" grants `openid`, `profile`, `email`. The Share on LinkedIn page documents only `POST https://api.linkedin.com/v2/ugcPosts` (text, article, image, video) and `POST https://api.linkedin.com/v2/assets?action=registerUpload`. Source: LL/shared/authentication/getting-access; LL/consumer/integrations/self-serve/share-on-linkedin
- Reviewed: "Community Management API" product grants `r_1st_connections_size r_basicprofile r_organization_followers r_organization_social r_organization_social_feed rw_organization_admin w_member_social w_member_social_feed w_organization_social w_organization_social_feed r_member_profileAnalytics r_member_postAnalytics`. Member analytics exist only through this product. Source: LL/marketing/increasing-access
- Development tier (default on approval): "500 API calls for an app for 24 hrs", "100 API calls per member of an App for 24 hrs", "All APIs with BATCH_GET: No API calls allowed", "Webhook for Social Actions: Push notifications disabled"; the integration must be built "within twelve (12) months of the provisioning". Standard tier: "No restrictions". Source: LL/marketing/increasing-access
- Who qualifies: "our Community Management APIs are only available to registered legal organizations for commercial use cases only". Required: business email (personal email fails), legal name, registered address, website, privacy policy, and a super admin of the company's LinkedIn Page must verify the app. App name must not contain LinkedIn or Microsoft names (examples given: "Linked", "In"). Source: LL/marketing/community-management-app-review
- Standard tier request: access form, a screen recording per use case (named use cases: Page Management, Brand Engagement, Page Analytics, Executive Management, Employee Advocacy) and test credentials. "Subsequent changes to your application's functionality after your application has been reviewed by LinkedIn may require re-review." Source: same page
- Rejection: "If your application is rejected, review the qualifications, create a new app, and submit a new Development tier access request form. You won't be able to re-apply for Development tier access with your existing app." Source: same page
- App isolation: "Only request Community Management API Development Tier access with new developer applications that don't have access to other API products." Source: CM/community-management-overview (FAQ)
- Integration requirements checklist CM-001 to CM-028 includes token heartbeat (`/me`), expiry detection, refresh-token use, re-triggering OAuth; a Technical Sign Off process with a live demo is being rolled out. Source: CM/integration-requirements-community-management
- "LinkedIn reserves the right to review applications and select partners at its discretion". Source: LL/marketing/increasing-access

**3. Account identity model**
- Author is `urn:li:person:{id}`. Get `id` from `GET https://api.linkedin.com/v2/userinfo` (`sub`, OpenID Connect) or `GET https://api.linkedin.com/v2/me` (`id`, `r_basicprofile`). Source: LL/consumer/integrations/self-serve/sign-in-with-linkedin-v2; LL/shared/integrations/people/profile-api; CM/shares/posts-api
- Top-level `location` on `/v2/me` is being removed (reminder issued August 2026). Source: LL/marketing/integrations/recent-changes
- No roles: the authenticated member is the only possible member author. Media owned by a member: "the caller must match the image owner". Source: CM/shares/images-api

**4. Post types and endpoints** (all `POST https://api.linkedin.com/rest/posts`, headers `Linkedin-Version: YYYYMM`, `X-Restli-Protocol-Version: 2.0.0`; body `author`, `commentary`, `visibility`, `distribution{feedDistribution:"MAIN_FEED", targetEntities, thirdPartyDistributionChannels}`, `lifecycleState:"PUBLISHED"`, `isReshareDisabledByAuthor`) Source: CM/shares/posts-api; CM/shares/post-api-schema

| Type | Body | Source |
|---|---|---|
| Text | `commentary` only | CM/shares/posts-api |
| Single image | `content.media.{id: urn:li:image:…, altText, title}` | CM/shares/images-api |
| Multi-image | `content.multiImage.images[{id, altText}]`, 2 to 20 images, organic only | CM/shares/multiimage-post-api |
| Carousel | Not available organically: "Only create sponsored carousel post" | CM/shares/posts-api |
| Video | `content.media.{id: urn:li:video:…, title}` | CM/shares/videos-api |
| Document | `content.media.{id: urn:li:document:…, title}` (`title` required) | CM/shares/documents-api |
| Link / article | `content.article{source, thumbnail, title, description}`; the API "does not support URL scraping", so title, description and an Images-API thumbnail must be supplied | CM/shares/posts-api; LL/marketing/integrations/ads/advertising-targeting/version/article-ads-integrations |
| Poll | `content.poll{question, options[{text}], settings{duration}}`, organic only | CM/shares/poll-post-api |
| Reshare | `reshareContext.parent: <share or ugcPost URN>` plus optional `commentary` | CM/shares/posts-api |
| Celebration | Cannot be created through the external API | CM/shares/celebration-post-api |

- `visibility` values: `CONNECTIONS`, `PUBLIC`, `LOGGED_IN`, `CONTAINER`. Source: CM/shares/post-api-schema
- Legacy route for Share on LinkedIn-only apps: `POST https://api.linkedin.com/v2/ugcPosts` with `shareMediaCategory` `NONE` | `ARTICLE` | `IMAGE` | `VIDEO`, visibility `PUBLIC` or `CONNECTIONS`. Source: LL/consumer/integrations/self-serve/share-on-linkedin

**5. Limits**
- Commentary: "The maximum length of the text of a UGC Post is 3,000 characters." This sentence appears only on the legacy UGC page; the Posts API page gives no number (error `FIELD_LENGTH_TOO_LONG`). How characters are counted, and whether `little` escape backslashes count, is not documented. Source: CM/shares/ugc-post-api; CM/shares/posts-api
- `commentary` uses the `little` text format: reserved characters `| { } @ [ ] ( ) < > # \ * _ ~` must be backslash-escaped. Mention `@[Name](urn:li:organization:123)`; hashtag `#tag` or `{hashtag|#|tag}`. Mention text must match the entity name exactly (case sensitive; a member mention may match one part of the name). Source: CM/shares/little-text-format
- Images: "less than 36,152,320 pixels"; "JPG, GIF, and PNG"; "GIF format supports up to 250 frames"; `altText` max 4,086 characters (recommended under 120). No file-size or aspect-ratio limit is documented. Source: CM/shares/images-api
- Multi-image: 2 to 20 images. Source: CM/shares/multiimage-post-api
- Video: "Length: Three seconds to 30 minutes"; "File size: Between 75kb and 500MB"; "File format: MP4". The `fileSizeBytes` field on the same page says "Maximum allowed Videos size is 5GB" (the two statements conflict). Captions: one SRT file, English only. Source: CM/shares/videos-api
- Documents: "can't exceed 100MB and 300 pages"; "PPT, PPTX, DOC, DOCX, and PDF". Source: CM/shares/documents-api
- Poll: question max 140 characters; 2 to 4 options; option text max 30 characters; `duration` `ONE_DAY` | `THREE_DAYS` | `SEVEN_DAYS` | `FOURTEEN_DAYS`; `isVoterVisibleToAuthor=false` returns 400; `MULTIPLE_VOTE` not supported. Source: CM/shares/poll-post-api
- Article: `title` under 400 characters, `description` under 4,086. Source: CM/shares/post-api-schema

**6. Media upload flow**
- Image: `POST https://api.linkedin.com/rest/images?action=initializeUpload` with `{"initializeUploadRequest":{"owner":"urn:li:person:…"}}` returns `value.uploadUrl`, `uploadUrlExpiresAt`, `image` (URN). `PUT` the bytes to `uploadUrl` with the bearer token. "`SYNCHRONOUS_UPLOAD` is not supported in Images API". Status via `GET https://api.linkedin.com/rest/images/{urn}`: `WAITING_UPLOAD`, `PROCESSING`, `AVAILABLE`, `PROCESSING_FAILED`. Source: CM/shares/images-api
- `w_member_social` is write-only on the versioned gateway: "tokens with only `w_member_social` permissions would be unable to perform a GET call" on `rest/images`, so a member-only token cannot poll image status. Source: CM/shares/images-api
- Document: `POST https://api.linkedin.com/rest/documents?action=initializeUpload`, same single-PUT flow, status at `GET /rest/documents/{urn}`. Source: CM/shares/documents-api
- Video: `POST https://api.linkedin.com/rest/videos?action=initializeUpload` `{owner, fileSizeBytes, uploadCaptions, uploadThumbnail}` returns `uploadInstructions[{firstByte, lastByte, uploadUrl}]`, `uploadToken`, `video` URN, `captionsUploadUrl`, `thumbnailUploadUrl`, `uploadUrlsExpireAt`. Split the file into 4 MB parts (4,194,304 bytes), `PUT` each with `Content-Type: application/octet-stream`, keep each response `ETag`. Then `POST /rest/videos?action=finalizeUpload` `{video, uploadToken, uploadedPartIds}`. Poll `GET /rest/videos/{urn}` for `status` and `processingFailureReason`. Source: CM/shares/videos-api
- Public URL ingestion: none documented; bytes must be uploaded.
- Upload errors: 400 `EXPIRED_UPLOAD_URL`, `MEDIA_ASSET_PROCESSING_FAILED`, `MEDIA_ASSET_WAITING_UPLOAD`, `INVALID_IMAGE_ID`, `INVALID_VIDEO_ID`. Source: CM/shares/images-api; CM/shares/videos-api
- Legacy asset doc: if a post is created before image processing succeeds and processing then fails, "the post won't be visible to members". Source: CM/shares/vector-asset-api

**7. Publish semantics**
- `201 Created`; the post id is in response header `x-restli-id`, either `urn:li:share:{id}` or `urn:li:ugcPost:{id}`. Source: CM/shares/posts-api
- Only `PUBLISHED` can be sent as `lifecycleState`. Reads can show `DRAFT`, `PUBLISHED`, `PUBLISH_REQUESTED` (still processing), `PUBLISH_FAILED` ("An edit is required in order to re-attempt publishing"), with `lifecycleStateInfo.contentStatus` / `reviewStatus`. Reading the unpublished state needs `viewContext=AUTHOR`; reading a member's own post needs the closed `r_member_social`. Source: CM/shares/post-api-schema; CM/shares/posts-api
- Public URL: `https://www.linkedin.com/feed/update/urn:li:ugcPost:<id>/`. Source: CM/shares/posts-api
- Native scheduling: no scheduling field exists in the Posts schema. Source: CM/shares/post-api-schema
- Edit: `POST https://api.linkedin.com/rest/posts/{encoded urn}` with header `X-RestLi-Method: PARTIAL_UPDATE`; only `commentary`, `contentCallToActionLabel`, `contentLandingPage`, `lifecycleState`, `adContext` can change; returns 204. `author` and `distribution` are create-only; poll content cannot be updated. Source: CM/shares/posts-api; CM/shares/poll-post-api
- Delete: `DELETE https://api.linkedin.com/rest/posts/{encoded urn}`, idempotent, 204. No batch delete. Source: CM/shares/posts-api
- Duplicate guard: 422 "Content is a duplicate of {share or UGC URN}"; "Wait 10 minutes for the duplicate restriction to expire or modify the content". Source: CM/shares/ugc-post-api

**8. First comment / author replies**
- `POST https://api.linkedin.com/rest/socialActions/{shareUrn|ugcPostUrn|commentUrn}/comments` with `{actor: "urn:li:person:…", object, message{text, attributes}, parentComment}`; id in `x-restli-id`. Scope `w_member_social_feed`. Edit changes only message text/attributes; delete `DELETE …/comments/{id}?actor=`. Source: CM/shares/comments-api
- 429 "Comment create throttled: creation rate limit exceeded for member" (a one-minute limit). Inline image in a comment: the page shows a sample and also a 403 "Unpermitted fields present in REQUEST_BODY … [/content]" (inconsistent). Source: CM/shares/comments-api
- Reading comments on a member's post needs the restricted `r_member_social_feed`. Counts: `GET https://api.linkedin.com/rest/socialMetadata/{urn}` (`reactionSummaries`, `commentSummary.count`, `commentsState`). Disabling comments there "will delete all existing comments on the thread". Source: CM/shares/social-metadata-api

**9. Insights**
- Member post metrics exist (scope `r_member_postAnalytics`, Community Management API only): `GET https://api.linkedin.com/rest/memberCreatorPostAnalytics?q=entity&entity=(share:urn%3Ali%3Ashare%3A…)` or `(ugc:urn%3Ali%3AugcPost%3A…)` `&queryType=<metric>&aggregation=DAILY|TOTAL&dateRange=(start:(day,month,year),end:(…))`. Account aggregate: `q=me`. Source: CM/members/post-statistics
- Metrics (one per call): `IMPRESSION`, `MEMBERS_REACHED`, `RESHARE`, `REACTION`, `COMMENT`; from version 202604 also `POST_SAVE`, `POST_SEND`, `LINK_CLICKS`, `PREMIUM_CTA_CLICKS`, `FOLLOWER_GAINED_FROM_CONTENT`, `PROFILE_VIEW_FROM_CONTENT`. `DAILY` is not supported for `MEMBERS_REACHED`, `LINK_CLICKS`, `FOLLOWER_GAINED_FROM_CONTENT`, `PROFILE_VIEW_FROM_CONTENT`. "Daily impression metrics are not supported if given entity is post". For `q=me`: "RESHARE, REACTION, COMMENT are not consistent with UI at the moment". Version 202605 breaking change: `metricType` changed from object to string. Source: CM/members/post-statistics
- Member video: `GET https://api.linkedin.com/rest/memberCreatorVideoAnalytics?q=entity…` with `VIDEO_PLAY` (2 seconds or more), `VIDEO_VIEWER`, `VIDEO_WATCH_TIME` (ms). Not available after one year from post creation; `VIDEO_VIEWER` and `VIDEO_WATCH_TIME` have no daily or time-bound form; a non-video post returns 500. Source: CM/members/video-statistics
- Member followers: `GET https://api.linkedin.com/rest/memberFollowersCount?q=me` (from 202504) and `?q=dateRange&dateRange=(…)` daily (from 202505); scope `r_member_profileAnalytics`. Source: CM/members/follower-statistics
- Latency and maximum lookback for member post analytics: not documented.

**10. Rate limits and quotas**
- Limits are per application and per member, daily, "reset at midnight UTC"; breach returns 429. "Standard rate limits are not published in documentation"; actual numbers are only in the Developer Portal Analytics tab for endpoints the app has already called. Email alert at 75% of the application quota (1 to 2 hours late). No rate-limit response headers are documented. Source: LL/shared/api-guide/concepts/rate-limits
- Share on LinkedIn (`/v2/ugcPosts`): "Member | 150 Requests", "Application | 100,000 Requests" per day. This is the only published figure near "150 member posts/day"; it counts requests, not posts. Source: LL/consumer/integrations/self-serve/share-on-linkedin
- Development tier caps: see item 2.
- Posting throttles: 429 "UGC action was blocked because a share limit has been reached" (a daily per-author share limit, number not published); 429 "Resource level throttle {period} limit for calls to this resource is reached." Source: CM/shares/ugc-post-api

**11. Error model**
- Body `{message, serviceErrorCode, status}` (newer schema adds `code`, `errorDetails`, on ad endpoints only). Policy: do not parse messages; branch on HTTP status and error code. Source: LL/marketing/error-responses; LL/shared/breaking-change-policy
- Posts API codes: 400 `INVALID_URN_TYPE`, `INVALID_URN_ID`, `MISSING_FIELD`, `INVALID_VALUE_FOR_FIELD`, `FIELD_LENGTH_TOO_LONG`, `INVALID_VALUE_BLANK_FIELD`; 401 `EMPTY_ACCESS_TOKEN`; 403 `ACCESS_DENIED`; 404 `NOT_FOUND`; 409 `CONFLICT` (retry); 422 `UNPROCESSABLE_ENTITY`; 429 `TOO_MANY_REQUESTS`; 500; 503. Source: CM/shares/posts-api
- Treat distinctly: 401 "Invalid access token" / "Expired access token" / "The token has been revoked" (reconnect); 401 "Member is unauthorized to create UserGeneratedContent"; 403 (scope or role missing); 422 duplicate; 429 share limit vs resource throttle; 400 `VERSION_MISSING` ("A version must be present. Please specify a version by adding the Linkedin-Version header."); 426 `NONEXISTENT_VERSION` ("Requested version yyyymmdd is not active"); "Access token downstream verification failures return a 500". Source: LL/shared/api-guide/concepts/error-handling; LL/marketing/versioning; CM/shares/ugc-post-api
- OAuth callback errors: `user_cancelled_login`, `user_cancelled_authorize`. Refresh failure: 400 `invalid_request` "The provided authorization grant or refresh token is invalid, expired or revoked". Source: LL/shared/authentication/authorization-code-flow; LL/shared/authentication/programmatic-refresh-tokens

**12. Versioning and change cadence**
- Monthly versions under `https://api.linkedin.com/rest/`, header `Linkedin-Version: YYYYMM`; each version is "supported for a minimum of one (1) year"; unversioned calls are rejected. Latest: "November 2026 | 202611". Source: LL/marketing/versioning
- Sunsets in the next 12 months: 202511 on Nov 16, 2026 (already past); 202601 January 15, 2027; 202602 Feb 15, 2027; 202603 March 16, 2027; 202604 April 15, 2027; 202605 May 15, 2027; 202606 June 15, 2027; 202607 July 15, 2027; 202608 August 17, 2027; 202609 September 15, 2027; 202610 October 15, 2027; 202611 November 16, 2027. Source: LL/marketing/integrations/migrations; LL/marketing/versioning
- Breaking changes: advance email notice with no fixed period; LinkedIn may change without notice for critical bugs, legal, security or privacy reasons. Source: LL/shared/breaking-change-policy
- The legacy `/v2/ugcPosts` version deprecation "is applicable for partners with Marketing permissions only." Source: CM/shares/ugc-post-api

**13. Webhooks**
- None for member posts, post processing status, member comments or token revocation. The only documented social webhook is for organizations (B13). Source: CM/organizations/organization-social-action-notifications

**14. Policy constraints**
- API Terms of Use prohibited use 26: "Use the Content or the APIs to automate posting on the LinkedIn Services." Also: obtain the user's legally valid consent before accessing their content, publish your own user agreement and privacy policy, delete data on user request. Source: `https://www.linkedin.com/legal/l/api-terms-of-use`
- Marketing API Terms: "If there is a conflict between these LMA Terms and the API Terms of Use, these LMA Terms will control"; Member Profile Management APIs let a Marketing Application manage Member Profiles "on behalf of Authorized Clients"; stored client data must be deleted within 10 days of the client ending service; no making data available to non-Clients. Source: `https://www.linkedin.com/legal/l/marketing-api-terms`
- Restricted uses: no social feeds built from the data; no use of member data for advertising, sales or recruiting; no export; "No Headless or Fake Accounts ... or use individual profiles to manage multiple customers' accounts"; member data shown only to people associated with that profile. Source: LL/marketing/restricted-use-cases
- Storage limits: other members' profile data 24 hours; members' social activity data 48 hours; IDs/URNs and the authenticated member's own profile data unrestricted. No row names member analytics data. Source: LL/marketing/data-storage-requirements
- Polls must not ask for political opinions, health status or other sensitive data. Source: CM/shares/poll-post-api
- Test accounts: up to five manually created, named "Test Profile at [company]". Source: `https://www.linkedin.com/legal/l/api-terms-of-use`

**15. Traps**
- The refresh token's 365 days do not slide; every member must reconsent at least yearly, and every 60 days if the app has no refresh tokens.
- A member cannot read back their own posts or comments through the API (`r_member_social`, `r_member_social_feed` closed), and cannot poll image status with `w_member_social` alone; `PUBLISH_FAILED` on a member post is therefore not observable by reading the post.
- Member analytics require the reviewed Community Management API, which must sit on an app with no other product.
- A rejected Community Management app can never reapply; a new app is required.
- Adding a scope later invalidates every existing token for that member.
- Development tier allows 500 calls per app per day in total, across all tenants.
- Link posts get no preview unless title, description and an uploaded thumbnail are sent.
- Video size is stated as both 500MB and 5GB on the same page.
- The id returned can be `urn:li:share:` or `urn:li:ugcPost:`; analytics calls take a different parameter name for each.
- Unescaped `( ) [ ] # @ * _ ~ < > { } | \` in commentary breaks or alters the post.

---

## B. LinkedIn company Pages

**1. Auth**
- Same flow, endpoints, 60-day access token, 365-day non-sliding refresh token, introspection and re-consent rules as A1 (the token belongs to the member who is a Page admin, not to the Page). Source: LL/shared/authentication/authorization-code-flow; LL/shared/authentication/programmatic-refresh-tokens
- Scopes: post `w_organization_social`; read Page posts `r_organization_social`; comment/react as Page `w_organization_social_feed`; read comments/reactions `r_organization_social_feed`; Page list, analytics and webhooks `rw_organization_admin`; follower data `r_organization_followers`. Source: LL/marketing/increasing-access; CM/shares/posts-api; CM/shares/comments-api
- Extra cause of lost access: the member loses the Page role (calls return 403; webhook subscription is removed silently). Source: CM/organizations/organization-social-action-notifications

**2. Access gates**
- Every Page scope requires the Community Management API product; nothing for Pages is self-serve. Development tier, Standard tier, eligibility, screen recording, rejection and app-isolation rules are as A2. Source: LL/marketing/increasing-access; LL/marketing/community-management-app-review; CM/community-management-overview
- Before Standard approval: 500 calls per app per 24 hours, 100 per member per 24 hours, no BATCH_GET, no webhook push. Source: LL/marketing/increasing-access

**3. Account identity model**
- Author `urn:li:organization:{id}`. Organization brands are a separate entity with their own statistics resource (`brandPageStatistics`). Source: CM/shares/posts-api; CM/organizations/page-statistics
- List Pages the member administers: `GET https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED` (scope `rw_organization_admin`). Roles: `ADMINISTRATOR`, `DIRECT_SPONSORED_CONTENT_POSTER`, `RECRUITING_POSTER`, `LEAD_CAPTURE_ADMINISTRATOR`, `LEAD_GEN_FORMS_MANAGER`, `ANALYST`, `CURATOR`, `CONTENT_ADMINISTRATOR`. States: `APPROVED`, `REJECTED`, `REQUESTED`, `REVOKED`. "Access to a Company Page cannot be granted or updated through the API." Source: CM/organizations/organization-access-control-by-role
- Role needed per scope: `w_organization_social` / `r_organization_social`: `ADMINISTRATOR`, `DIRECT_SPONSORED_CONTENT_POSTER`, `CONTENT_ADMIN` (the getting-started page instead lists `ADMINISTRATOR DIRECT_SPONSORED_CONTENT_POSTER LEAD_GEN_FORMS_MANAGER`); `w_organization_social_feed`: `ADMINISTRATOR`, `DIRECT_SPONSORED_CONTENT_POSTER`, `RECRUITING_POSTER`; `rw_organization_admin`: `ADMINISTRATOR` only. Source: CM/shares/posts-api; LL/marketing/getting-started; CM/shares/comments-api
- Page details and logo: organization lookup API. Follower count: `GET https://api.linkedin.com/rest/networkSizes/urn:li:organization:{id}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`. Source: CM/organizations/organization-lookup-api; CM/organizations/follower-statistics

**4. Post types and endpoints**
- Same endpoint and bodies as the A4 table with `author: "urn:li:organization:{id}"`; media `owner` must be the organization URN. Multi-image and poll are organic only; organic carousel is not supported. Source: CM/shares/posts-api
- Targeted organic posts: `distribution.targetEntities`; the targeted audience must exceed 300 members. Source: CM/shares/posts-api

**5. Limits**
- Identical to A5.

**6. Media upload flow**
- Identical to A6 with `owner: "urn:li:organization:{id}"`. Status polling works because Page tokens carry `w_organization_social`. Source: CM/shares/images-api; CM/shares/videos-api; CM/shares/documents-api

**7. Publish semantics**
- Identical to A7. Additionally Page posts can be read back: `GET https://api.linkedin.com/rest/posts/{encoded urn}?viewContext=AUTHOR` and `GET https://api.linkedin.com/rest/posts?author={encoded org urn}&q=author&count=10&sortBy=LAST_MODIFIED` (max `count` 100), scope `r_organization_social`. Source: CM/shares/posts-api
- No native scheduling. Source: CM/shares/post-api-schema

**8. First comment / author replies**
- Same endpoint as A8 with `actor: "urn:li:organization:{id}"`; edits and deletes pass `?actor=<org urn>`. Scope `w_organization_social_feed`; reading comments `r_organization_social_feed`. Source: CM/shares/comments-api
- Reactions as Page: `POST https://api.linkedin.com/rest/reactions?actor=<org urn>`. Source: CM/shares/reactions-api

**9. Insights**
- Per post (lifetime only): `GET https://api.linkedin.com/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity={org urn}&shares=List(…)` or `&ugcPosts=List(…)`. Fields: `clickCount`, `commentCount`, `engagement`, `impressionCount`, `likeCount` (can be negative), `shareCount`, `uniqueImpressionsCount`. Time-bound per-post data is not supported. Organic only. Posts with no activity are omitted. No pagination. Source: CM/organizations/share-statistics
- Page aggregate: same endpoint with `timeIntervals=(timeRange:(start,end),timeGranularityType:DAY|MONTH)`; "returns share data only within the past 12 months, using a rolling 12-month window". Time-bound `shareCount` excludes instant reposts. Source: CM/organizations/share-statistics
- Followers: `GET https://api.linkedin.com/rest/organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity={org urn}`; lifetime demographic facets (top 100 per facet); time-bound `DAY`/`WEEK`/`MONTH` "from 12 months before the request date (UTC) till 2 days before the request date". No total count here; use `networkSizes`. Source: CM/organizations/follower-statistics
- Page views: `GET https://api.linkedin.com/rest/organizationPageStatistics?q=organization&organization={org urn}` (`DAY`/`MONTH`): `allPageViews`, `overviewPageViews`, careers/jobs/lifeAt views, desktop/mobile splits, `uniquePageViews`, button `clicks`. Source: CM/organizations/page-statistics
- Video: `GET https://api.linkedin.com/rest/videoAnalytics?q=entity&entity={ugcPost urn}&type=VIDEO_VIEW|VIEWER|TIME_WATCHED|TIME_WATCHED_FOR_VIDEO_VIEWS&aggregation=DAY|WEEK|ALL` (a view is 3 seconds or more; data available for six months); scope `r_organization_social`. Source: CM/shares/video-analytics-api
- Scope for the three statistics endpoints: `rw_organization_admin` (role `ADMINISTRATOR`). Data is "best effort accurate and shouldn't be used for billing". Latency: only the follower 2-day lag is documented. Source: CM/organizations/share-statistics; CM/organizations/follower-statistics

**10. Rate limits and quotas**
- As A10 (daily, per app and per member, midnight UTC, numbers unpublished, no headers). Development tier caps apply. Source: LL/shared/api-guide/concepts/rate-limits; LL/marketing/increasing-access
- A published daily post cap for Pages was not found.

**11. Error model**
- As A11. Page-specific: 403 `ACCESS_DENIED` when the member lacks the Page role; for webhooks, 401 means the member no longer authorizes the app and 403 means the member is no longer an admin. Source: CM/shares/posts-api; CM/organizations/organization-social-action-notifications

**12. Versioning and change cadence**
- As A12. Recent Page-adjacent changes: Videos API `templateName` / `linkbackContext` (202602); Boost APIs (202610, Advertising API product, not Community Management). Source: LL/marketing/integrations/recent-changes

**13. Webhooks**
- Subscribe: `PUT https://api.linkedin.com/rest/eventSubscriptions/(developerApplication:urn:li:developerApplication:{id},user:urn:li:user:{member ID},entity:urn:li:organization:{id},eventType:ORGANIZATION_SOCIAL_ACTION_NOTIFICATIONS)` with the webhook URL; scope `rw_organization_admin`. Events: `LIKE`, `COMMENT`, `SHARE`, `SHARE_MENTION`, `ADMIN_COMMENT`, `COMMENT_EDIT`, `COMMENT_DELETE`; public posts only; batches of 10; retried every 5 minutes for 8 hours. Source: CM/organizations/organization-social-action-notifications
- Pull fallback: `GET https://api.linkedin.com/rest/organizationalEntityNotifications?q=criteria&actions=List(…)&organizationalEntity=…`, retained 60 days. Source: same page
- Endpoint validation: LinkedIn sends `GET` with `challengeCode`; reply within 3 seconds with JSON `{challengeCode, challengeResponse}` where `challengeResponse` = hex HMAC-SHA256 of `challengeCode` keyed with the client secret; revalidated every 2 hours; blocked after 3 failures. Each event carries header `X-LI-Signature` = hex HMAC-SHA256 of `"hmacsha256=" + raw body`. HTTPS only; ngrok not supported. Source: LL/shared/api-guide/webhook-validation
- Push is disabled in Development tier. No webhook for post processing or publish status. Source: LL/marketing/increasing-access

**14. Policy constraints**
- As A14 (API Terms item 26; Marketing API Terms control on conflict and permit Page management "on behalf of Authorized Clients"; restricted use cases). Source: `https://www.linkedin.com/legal/l/api-terms-of-use`; `https://www.linkedin.com/legal/l/marketing-api-terms`; LL/marketing/restricted-use-cases
- Storage limits: organizations' social activity data six weeks (six months if the organization authenticated into the app); organization profile data eight weeks for authenticated organizations; Page admin and reporting data one year; other members' profile data 24 hours; members' social activity 48 hours. Member data may be shown only to people associated with that Page. Source: LL/marketing/data-storage-requirements; LL/marketing/restricted-use-cases

**15. Traps**
- The connection is a person, not the Page: if that admin leaves, loses the role, or their token expires, every Page they connected stops and the webhook subscription disappears without notice.
- The Page list call (`organizationAcls`) sits under `rw_organization_admin`, which the docs restrict to organizations where the member is `ADMINISTRATOR`; whether Pages where the member holds only a posting role are returned is not stated.
- The role name is written `CONTENT_ADMIN` on the Posts page and `CONTENT_ADMINISTRATOR` on the ACL page.
- Per-post statistics are lifetime totals only; a post with zero activity is missing from the response, not zero.
- Share statistics older than 12 months are gone; follower time series stop 2 days before today.
- `likeCount` can be negative.
- Organic carousel does not exist; multi-image is the nearest type.
- Turning comments off deletes existing comments.

---

## C. Reddit (user profile and subreddits)

Source status: `https://www.reddit.com/dev/api`, `https://www.reddit.com/api/v1/scopes`, `https://redditinc.com/policies/data-api-terms` and `https://redditinc.com/policies/developer-terms` were read by direct HTTP request [direct]. Every support.reddithelp.com page returned HTTP 403 (bot challenge) and is known only from search-index excerpts [snippet]. The fetch and search tools later refused reddit.com and redditinc.com as "not accessible to our user agent", and a batch of alternate Reddit URLs was denied by the session's permission system, so no further Reddit requests were made.

**1. Auth**
- Flow: OAuth 2.0 authorization code. `https://www.reddit.com/api/v1/authorize` (`client_id`, `response_type=code`, `state`, `redirect_uri`, `duration=temporary|permanent`, `scope`); token at `https://www.reddit.com/api/v1/access_token` with HTTP Basic `client_id:client_secret`; API calls go to `oauth.reddit.com`. App types: web app, installed app, script. Source: `https://github.com/reddit-archive/reddit/wiki/OAuth2` [archived]
- Scopes [direct, `https://www.reddit.com/api/v1/scopes` and `https://www.reddit.com/dev/api`]: post and comment `submit` ("Submit links and comments from my account."); edit/delete `edit` ("Edit and delete my comments and submissions."); flair `flair` ("Select my subreddit flair. Change link flair on my submissions."); identity `identity` ("Access my reddit username and signup date."); subreddit list and karma `mysubreddits` ("Access the list of subreddits I moderate, contribute to, and subscribe to."); read posts `read`; own post history `history`; moderator-only `modposts` (mark NSFW/spoiler, lock), `modtraffic` ("Access traffic stats in subreddits I moderate."). There is no scope for post insights.
- Access token: "All bearer tokens expire after 1 hour". Refresh token only when `duration=permanent`; refreshed with `grant_type=refresh_token` (no new refresh token returned); no expiry stated. Revoke: `https://www.reddit.com/api/v1/revoke_token` (`token`, `token_type_hint`; always 204). Source: `https://github.com/reddit-archive/reddit/wiki/OAuth2` [archived]
- What forces re-consent: not stated on any page that loaded.

**2. Access gates**
- "You must request access and get explicit approval before accessing any Reddit data through our API"; commercial purposes need "explicit written approval". Source: Responsible Builder Policy, `https://support.reddithelp.com/hc/en-us/articles/42728983564564-Responsible-Builder-Policy` [snippet]
- "you cannot use any Reddit developer tools and services for commercial purposes without first getting our permission"; commercial means "any use by a business or as part of a monetized product or service"; "Reddit will require a contract"; whether access is paid depends on the use. Source: `https://support.reddithelp.com/hc/en-us/articles/14945211791892` [snippet]
- Data API Terms 3.1: "If you are interested in using the Data APIs for commercial purposes, research in excess of rate limits, or for any use that is not expressly permitted ... you will need to enter into a separate agreement with Reddit". 3.2: must not "sell, lease, or sublicense the Data APIs or access thereto or derive revenues from the use or provision of the Data APIs ... unless there is express written approval from Reddit". 2.9: Reddit may limit "the number of API requests ... or the number of App Users you may serve". Source: `https://redditinc.com/policies/data-api-terms` ("Last Revised July 20, 2026") [direct]
- Developer Terms 4.1: no use "by or on behalf of a business or as part of a service or product that is monetized" without written approval; 3.1: App Review at Reddit's discretion, including "after hitting API rate limits". Source: `https://redditinc.com/policies/developer-terms` ("Last Revised March 24, 2026") [direct]
- Public Data API wind-down: "New requests for public API access will no longer be accepted" from October 31, 2026; "API access removal begins" January 12, 2027 for apps and users that have not registered or responded to Reddit's outreach; "remaining public API access ends" March 2027; public apps and bots are directed to the Developer Platform (Devvit). Source: Changelog October 8, 2026 `https://support.reddithelp.com/hc/en-us/articles/54353370049684-Changelog-October-8-2026`; Changelog November 10, 2026 `https://support.reddithelp.com/hc/en-us/articles/55472297340308-Changelog-November-10-2026` [snippet]
- App Migration Program: March 31, 2026 to December 31, 2026; migrate a Data API app to the Developer Platform by December 31, 2026; app must predate March 25, 2026. Source: `https://support.reddithelp.com/hc/en-us/articles/47822311698452` [snippet]
- An enterprise request form exists (`https://support.reddithelp.com/hc/en-us/requests/new?ticket_form_id=14868593862164`, option `api_request_type_enterprise`); whether a contracted OAuth Data API route for third-party publishing survives March 2027, and its price, is not confirmed.
- Before approval: nothing is permitted under the Responsible Builder Policy wording above.
- Devvit alternative: an app can post as the user only with `"permissions":{"reddit":{"asUser":["SUBMIT_POST","SUBMIT_COMMENT","SUBSCRIBE_TO_SUBREDDIT"]}}` and `runAs: 'USER'`; "This can only happen on an explicit manual action, e.g. from a button."; "No automated actions"; until the app is approved, "`runAs: 'USER'` will operate from the app account unless the app owner takes the action." Source: reddit/devvit-docs `docs/capabilities/server/userActions.mdx` [devvit-docs]
- Devvit runs only in subreddits where it is installed; outbound HTTP needs a per-app exact-hostname allowlist reviewed in 1 to 2 business days, 30-second timeout, Terms and Privacy Policy required; Public Limited mode allows up to 100 subreddits. Source: reddit/devvit-docs `docs/capabilities/http-fetch.mdx`, `docs/guides/launch/launch-guide.md` [devvit-docs]

**3. Account identity model**
- Things are addressed by fullname: `t1_` comment, `t2_` account, `t3_` link (post), `t4_` message, `t5_` subreddit. Source: `https://www.reddit.com/dev/api` [direct]
- Current user: `GET /api/v1/me` [`identity`]. Karma by subreddit: `GET /api/v1/me/karma` [`mysubreddits`]. Subreddits: `GET /subreddits/mine/{where}` with `where` = `subscriber`, `contributor`, `moderator`, `streams` [`mysubreddits`]. Subreddit info and rules: `GET /r/{subreddit}/about`, `GET /r/{subreddit}/about/rules` [`read`]. Source: `https://www.reddit.com/dev/api` [direct]
- Posting to the user's own profile (a `u_<name>` target for `sr`): not documented on `https://www.reddit.com/dev/api`; not confirmed.
- Roles: moderator, approved submitter (`contributor`), subscriber. Whether a given user may post in a given subreddit is not exposed by any documented endpoint.

**4. Post types and endpoints**
- `POST /api/submit` [`submit`]: `sr` ("subreddit name"), `kind` "one of (link, self, image, video, videogif)", `title` ("title of the submission. up to 300 characters long"), `text` ("raw markdown text") or `richtext_json` (error if both), `url`, `video_poster_url`, `flair_id` ("a string no longer than 36 characters"), `flair_text` ("a string no longer than 64 characters"), `nsfw`, `spoiler`, `sendreplies`, `resubmit`, `api_type` (`json`), `collection_id`, `ad`, `app`, `extension`, `g-recaptcha-response`, `recaptcha_token`, `post_set_id`, `post_set_default_post_id`. Source: `https://www.reddit.com/dev/api` [direct]
- Gallery, poll and crosspost: no endpoint or parameter (`submit_gallery_post`, `crosspost_fullname`, poll submit) appears on that page; not confirmed.
- Per-subreddit requirements: `GET /api/v1/{subreddit}/post_requirements` [`submit`] returns `body_blacklisted_strings`, `body_restriction_policy` (`required` | `notAllowed` | `none`), `domain_blacklist`, `domain_whitelist`, `is_flair_required`, `title_blacklisted_strings`, `title_required_strings`, `title_text_max_length`, `title_text_min_length`; the page calls the list non-exhaustive. Source: `https://www.reddit.com/dev/api` [direct]
- Flair: `GET [/r/subreddit]/api/link_flair_v2` [`flair`] ("Will not return flair if the user cannot set their own link flair and they are not a moderator that can set flair."); set after the fact with `POST [/r/subreddit]/api/selectflair` [`flair`] (`flair_template_id`, `link`, `text`). Submission text shown by the subreddit: `GET [/r/subreddit]/api/submit_text` [`submit`]. Source: same page
- NSFW/spoiler after posting: `POST /api/marknsfw`, `/api/unmarknsfw`, `/api/spoiler`, `/api/unspoiler` are listed under `modposts`. Source: same page

**5. Limits**
- Title: 300 characters; a subreddit can narrow it (`title_text_min_length`, `title_text_max_length`). Flair text 64 characters. Source: `https://www.reddit.com/dev/api` [direct]
- Body: 40,000 characters (80,000 with Premium). Video: 15 minutes (30 with Premium); videos are not allowed in private or mature communities. Source: support.reddithelp.com Changelog November 4, 2025 and Premium help page [snippet; article ids not recorded]
- Gallery image count, image/video file size, accepted formats, dimensions: not confirmed.

**6. Media upload flow**
- Not documented on `https://www.reddit.com/dev/api` (no `/api/media/asset.json` entry). Steps, public-URL ingestion and processing states for the Data API: not confirmed.
- Devvit only: `media.upload({url, type: 'image' | 'gif'})` takes a remote URL or data URL (`type: 'image'` for PNG, JPEG and WEBP; `'gif'` for GIF). Source: reddit/devvit-docs `docs/capabilities/server/media-uploads.mdx` [devvit-docs]

**7. Publish semantics**
- `POST /api/submit` is a single synchronous call; the response body is not documented on the page. Lookup afterwards: `GET [/r/subreddit]/api/info?id=<fullnames>` [`read`], `GET /by_id/{names}` [`read`], `GET /user/{username}/submitted` [`history`]. Permalink format: not documented. Source: `https://www.reddit.com/dev/api` [direct]
- Native scheduling: no API endpoint. The site feature "Scheduled and Recurring Posts" is for moderators with Manage Posts & Comments permission and for Reddit Pro accounts; "Scheduled posts for image and video posts are currently unavailable". Source: `https://support.reddithelp.com/hc/en-us/articles/15484443169556` [snippet]
- Edit: `POST /api/editusertext` [`edit`] "Edit the body text of a comment or self-post". Titles cannot be edited. Source: `https://www.reddit.com/dev/api` [direct]; `https://support.reddithelp.com/hc/en-us/articles/205191195` [snippet]
- Delete: the `edit` scope covers deletion per its description; the delete endpoint itself was not found on the parsed page; not confirmed.
- Inbox replies toggle: `POST /api/sendreplies` [`edit`]. Source: `https://www.reddit.com/dev/api` [direct]

**8. First comment / author replies**
- `POST /api/comment` (`thing_id` = `t3_…` for a top-level comment or `t1_…` for a reply, `text` or `richtext_json`, `return_rtjson`); scope `submit` for link and comment parents. Source: `https://www.reddit.com/dev/api` [direct]

**9. Insights**
- No Data API endpoint for post views or reach is documented. Post-level insights (views, views-per-hour for the first 24 hours, upvotes, upvote ratio, comments, shares, reposts) are an author-only site feature; Reddit Pro keeps hourly views 45 days. Source: `https://support.reddithelp.com/hc/en-us/articles/35363096996500`, `https://support.reddithelp.com/hc/en-us/articles/47618462633364` [snippet]
- Which fields `GET /api/info` returns for a post (score, comment count, upvote ratio) is not documented on the page; not confirmed.
- Account level: `GET /api/v1/me/karma` [`mysubreddits`]. Subreddit traffic for moderators: `GET /r/{subreddit}/about/traffic` (listed under `modconfig` on dev/api; the scopes list has a separate `modtraffic`). Source: `https://www.reddit.com/dev/api`, `https://www.reddit.com/api/v1/scopes` [direct]
- Devvit has no insights API in the files read.

**10. Rate limits and quotas**
- "100 queries per minute (QPM) per OAuth client id", averaged over a time window (10 minutes); headers `X-Ratelimit-Used`, `X-Ratelimit-Remaining`, `X-Ratelimit-Reset`; "Traffic not using OAuth or login credentials will be blocked, and the default rate limit will not apply." Source: Reddit Data API Wiki, `https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki` [snippet]
- The older figure "Clients connecting via OAuth2 may make up to 60 requests per minute" is from `https://github.com/reddit-archive/reddit/wiki/API` [archived] and is superseded by the wiki above.
- User-Agent must be `<platform>:<app ID>:<version string> (by /u/<reddit username>)`; "NEVER lie about your user-agent." Source: same archived page; Data API Terms 2.8 "will not misrepresent or mask either the user agent or OAuth identity" [direct]
- Posting frequency: the "You're doing that too much" cap targets new, low-karma accounts and accounts new to a community; Premium does not lift it; no numbers are published. Source: `https://support.reddithelp.com/hc/en-us/articles/204579879` [snippet]
- Communities can require karma, account age or verification; thresholds are not disclosed; the Poster Eligibility Guide / Post Check is a site feature updated every six hours with no documented API. Source: `https://support.reddithelp.com/hc/en-us/articles/33702751586836` [snippet]

**11. Error model**
- No error catalogue is published on `https://www.reddit.com/dev/api`. OAuth errors: `access_denied`, `unsupported_response_type`, `invalid_scope`, `invalid_request`, `unsupported_grant_type`, `NO_TEXT`, `invalid_grant`. Source: `https://github.com/reddit-archive/reddit/wiki/OAuth2` [archived]
- Submit-time codes (flair required, rate limit, subreddit not allowed, banned, title too long) and their JSON shape: not confirmed.

**12. Versioning and change cadence**
- The Data API has no version scheme. Data API Terms 5.2: "Reddit may change, suspend, or discontinue any aspect of the Data APIs at any time"; access may be revoked "for any reason ... without notice". Source: `https://redditinc.com/policies/data-api-terms` [direct]
- Deprecations in the next 12 months: public Data API access removal starting January 12, 2027 and ending March 2027 (item 2). Source: Changelog October 8, 2026 and November 10, 2026 [snippet]
- Devvit: latest release 0.15.6 (November 23, 2026). Source: reddit/devvit-docs `docs/changelog.md` [devvit-docs]

**13. Webhooks**
- Data API: none documented.
- Devvit triggers, only in communities where the app is installed: `onPostSubmit`, `onPostCreate`, `onPostUpdate`, `onPostReport`, `onPostDelete`, `onPostFlairUpdate`, `onPostNsfwUpdate`, `onPostSpoilerUpdate`, `onCommentSubmit`, `onCommentCreate`, `onCommentUpdate`, `onCommentReport`, `onCommentDelete`, `onModAction`, `onModMail`, `onAutomoderatorFilterPost`, `onAutomoderatorFilterComment`, `onAppInstall`, `onAppUpgrade`, `onMentionInCommentCreate` (limited access). Source: reddit/devvit-docs `docs/capabilities/server/triggers.mdx` [devvit-docs]

**14. Policy constraints**
- Responsible Builder Policy: applies to bots, AI agents and non-human accounts; developers must register and keep a developer profile so the account carries the App label; "apps must not circumvent any labeling performed by Reddit"; clearly specified purpose and scope; no mixed-use accounts; no vote or karma manipulation; no spam via automated posts or messages; no automation for unsolicited outreach; no selling, licensing or sharing Reddit data and no AI training without approval. Source: `https://support.reddithelp.com/hc/en-us/articles/42728983564564-Responsible-Builder-Policy` [snippet]
- Data API Terms: privacy policy required (2.6); must not "use the Data APIs to spam, incentivize, or harass users" (3.2); no retention "beyond your approved use case" (3.2); naming allowed only as "[name] for Reddit" (4.2). Developer Terms 7.3: delete data when no longer necessary, when the app stops, or when Reddit or the user asks. Source: `https://redditinc.com/policies/data-api-terms`, `https://redditinc.com/policies/developer-terms` [direct]
- Devvit rules: user actions "Do not automate these actions"; "No linking out to external apps"; apps linking external accounts need SOC2 Type II, a penetration test and read-only scopes; delete content on `PostDelete` / `CommentDelete`; stored user data deleted within 30 days recommended; apps cannot vote or follow. Source: reddit/devvit-docs `docs/devvit_rules.md`, `docs/capabilities/server/userActions.mdx` [devvit-docs]
- App label: accounts show "Developer Platform App" or "App"; a rule-breaking app is "actioned like any other user account". Source: `https://support.reddithelp.com/hc/en-us/articles/45376380316052` [snippet]

**15. Traps**
- As of 5 December 2026 new public Data API access requests are closed (since October 31, 2026) and existing public access ends by March 2027.
- The replacement (Devvit) forbids scheduled or automated posting as a user; a user-authored post needs a manual in-app action each time.
- The rate limit is per OAuth client id, not per user.
- Subreddit eligibility rules (karma, account age) are hidden and a post can be removed or filtered after a successful submit with no documented signal.
- Flair can be mandatory per subreddit and `link_flair_v2` returns nothing when the user cannot set flair.
- `post_requirements` is explicitly non-exhaustive.
- Titles are permanent; only self-post bodies can be edited.
- `https://www.reddit.com/dev/api` omits gallery, poll, crosspost, media upload and profile posting, so those have no official specification that loaded.
- Insights shown to authors on the site have no documented API.
- The archived OAuth wiki (2017) is the only official token-lifetime text that loaded.

---

## What I could not confirm

LinkedIn
- Whether Community Management API Development-tier apps are issued refresh tokens before Standard approval (docs say only "approved Marketing Developer Platform (MDP) partners").
- Whether a "Share on LinkedIn"-only app may call `POST /rest/posts`; the consumer page documents only `/v2/ugcPosts`.
- The 3,000-character commentary limit on the Posts API itself (stated only on the legacy UGC page), how characters are counted, and whether `little` escapes count.
- "150 member posts/day": the only published figure is "Member | 150 Requests" per day for Share on LinkedIn; the daily per-author share limit number is unpublished.
- Standard-tier rate limits per endpoint (unpublished by policy) and any Page daily post cap.
- Image file-size and aspect-ratio limits; the true video size cap (500MB vs 5GB on the same page).
- Latency and maximum lookback of member post analytics; latency of Page share statistics.
- Whether person IDs differ per application.
- Whether `organizationAcls` returns Pages where the member holds only a non-`ADMINISTRATOR` posting role.
- Whether comments support inline images (the page contradicts itself).
- Storage-duration rule for member analytics data (no row in the data storage table).
- Review turnaround times and any fee for Community Management API access.
- A fixed notice period for breaking changes (none is stated).
- The LinkedIn legal pages (`api-terms-of-use`, `marketing-api-terms`) were read without a visible revision date being recorded.

Reddit
- Full text of every support.reddithelp.com page (Data API Wiki, Responsible Builder Policy, Developer Platform & Accessing Reddit Data, both 2026 changelogs, migration program terms, insights, scheduled posts, eligibility, limits): HTTP 403 on fetch; facts above come from search-index excerpts only.
- developers.reddit.com was not loaded; Devvit facts come from the reddit/devvit-docs GitHub repository.
- Whether any contracted (enterprise) OAuth Data API route for third-party publishing on behalf of users continues after March 2027; its terms and price; current approval process and timing.
- Current official token lifetimes (only the 2017 archived wiki loaded), refresh token expiry, and what forces re-consent.
- Posting to a user profile (`u_<name>`), gallery, poll and crosspost submission; media upload endpoints, file limits, formats and processing states.
- The delete endpoint; the `/api/submit` response shape; permalink construction.
- Any error-code catalogue (flair required, rate limit, not allowed, banned).
- Numeric posting-frequency limits and per-subreddit eligibility thresholds; any API for Post Check.
- Any API for post views or other author insights; fields returned for a post by `/api/info`.
- Whether 100 QPM still applies to approved apps after the wind-down, and Devvit platform quotas.
- Article ids for the body-length and video-length statements (Changelog November 4, 2025 / Premium page).
