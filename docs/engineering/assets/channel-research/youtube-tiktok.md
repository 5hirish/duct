# YouTube and TikTok publishing APIs: sourced fact sheet (read 5 December 2026)

Source prefixes: `YT:` = https://developers.google.com/youtube · `GID:` = https://developers.google.com/identity/protocols · `GH:` = https://support.google.com · `TT:` = https://developers.tiktok.com/doc. Every page below was fetched and read on 5 Dec 2026 unless marked "not confirmed". Page stamps: YouTube reference pages "Last updated 2026-12-03 UTC"; TikTok pages "Last updated November 25-30, 2026".

Four premises in the brief are contradicted by the current official pages: (1) YouTube no longer locks uploads from unaudited projects to private (reversed 2 Nov 2026); (2) `videos.insert` no longer draws on the 10,000-unit pool (own bucket, 1 unit, 100 calls/day); (3) a YouTube community-posts API exists (`posts`, pilot only); (4) TikTok's token pages now state access token 2 hours and refresh token 180 days with rotation, not 24 h / 365 days.

---

## A. YouTube (Data API v3, Analytics API v2, Reporting API v1)

### A1. Auth
- **Flow:** OAuth 2.0 authorization code for web-server apps; refresh token only if `access_type=offline`, and only on the first consent unless `prompt=consent` is sent. Token endpoint `https://oauth2.googleapis.com/token`; revoke `https://oauth2.googleapis.com/revoke?token=...`. (GID:/oauth2/web-server ; YT:/v3/guides/authentication)
- **Service accounts do not work**: returns `youtubeSignupRequired` (401) "because a service account can't act as a YouTube channel"; only supported with `onBehalfOfContentOwner`. (YT:/v3/docs/errors)
- **Scopes, upload/publish.** `videos.insert` needs one of `https://www.googleapis.com/auth/youtube`, `.../auth/youtubepartner`, `.../auth/youtube.force-ssl`, `.../auth/youtube.upload`. (YT:/v3/docs/videos/insert) `thumbnails.set`: the same four. (YT:/v3/docs/thumbnails/set)
- **Scopes, edit/delete.** `videos.update` and `videos.delete`: `youtube`, `youtubepartner`, `youtube.force-ssl` only (not `youtube.upload`). (YT:/v3/docs/videos/update ; YT:/v3/docs/videos/delete) `playlistItems.insert`: same three. (YT:/v3/docs/playlistItems/insert) `captions.insert`: `youtubepartner` or `youtube.force-ssl`. (YT:/v3/docs/captions/insert)
- **Scopes, comments.** `commentThreads.insert` and `comments.insert`: `https://www.googleapis.com/auth/youtube.force-ssl` only. (YT:/v3/docs/commentThreads/insert ; YT:/v3/docs/comments/insert)
- **Scopes, identity/read.** `channels.list`: one of `youtube`, `youtubepartner`, `youtubepartner-channel-audit`, `youtube.readonly`, `youtube.force-ssl`. `videos.list`: `youtube`, `youtubepartner`, `youtube.readonly`, `youtube.force-ssl`. Neither accepts `youtube.upload`. (YT:/v3/docs/channels/list ; YT:/v3/docs/videos/list)
- **Scopes, analytics.** `https://www.googleapis.com/auth/yt-analytics.readonly` (user-activity metrics); `https://www.googleapis.com/auth/yt-analytics-monetary.readonly` (adds revenue/ad metrics; channel must be in YPP or 403). The page also states: "API requests to this method now require access to the https://www.googleapis.com/auth/youtube.readonly scope." (YT:/analytics/reference/reports/query ; YT:/analytics/channel_reports)
- **Scope list with consent text:** `youtube` "Manage your YouTube account"; `youtube.force-ssl` "See, edit, and permanently delete your YouTube videos, ratings, comments, and captions"; `youtube.readonly` "View your YouTube account"; `youtube.upload` "Manage your YouTube videos". (YT:/v3/guides/authentication)
- **Access token lifetime:** returned as `expires_in` ("remaining lifetime of the access token in seconds"; doc example `3920`). A fixed 3600 s is not stated on the page. (GID:/oauth2/web-server)
- **Refresh token:** "valid until the user revokes access or the refresh token expires". Stops working when: user revoked; "has not been used for six months"; "user changed passwords and the refresh token contains Gmail scopes" (YouTube scopes are not Gmail scopes); account exceeded the max live refresh tokens; time-based access expired; Workspace admin restricted the service (`admin_policy_enforced`). (GID:/oauth2)
- **Testing-mode expiry:** consent screen External + publishing status "Testing" => refresh token "expiring in 7 days" unless only `userinfo.email`, `userinfo.profile`, `openid` are requested. (GID:/oauth2 ; GH:/cloud/answer/15549945)
- **Per-client cap:** "limit of 100 refresh tokens per Google Account per OAuth 2.0 client ID. If the limit is reached, creating a new refresh token automatically invalidates the oldest refresh token without warning." A larger cross-client cap also exists (number not given). (GID:/oauth2)
- `refresh_token_expires_in` appears only when the user granted time-based access. (GID:/oauth2/web-server)

### A2. Access gates
- **OAuth verification:** needed before public launch if sensitive or restricted scopes are requested. "The sensitive scope verification process can take up to 10 days to complete." Restricted scopes "can potentially take several weeks" plus an annual security assessment (CASA). The page's example of a sensitive scope: "deleting a YouTube video". (GID:/oauth2/production-readiness/sensitive-scope-verification ; GID:/oauth2/production-readiness/restricted-scope-verification) The Unverified-apps help page says verification "might require several months" depending on data sensitivity. (GH:/cloud/answer/7454865)
- **Verification inputs:** homepage on a verified domain (not a login page), privacy policy on the same domain and linked from homepage and consent screen, domain ownership via Search Console by a project Owner/Editor, per-scope justification, demo video (YouTube, Unlisted) showing the full OAuth grant with the consent screen in English. Changing redirect URIs, JS origins or product name after verification requires re-verification. (GH:/cloud/answer/13464321 ; GH:/cloud/answer/7454865)
- **Unverified app:** "unverified app" screen before consent; user cap "100 new users in total", which "applies over the entire lifetime of the project, and it cannot be reset or changed". Testing status: "up to 100 test users", warning screen, authorizations "expire seven days from the time of consent". (GH:/cloud/answer/15549945 ; GH:/cloud/answer/7454865)
- **Separate projects for testing and production** are required by Google's OAuth policies. (GID:/oauth2/production-readiness/policy-compliance) YouTube's policy says "you must create exactly one (1) API Project for that API Client". (YT:/terms/developer-policies, III.D)
- **YouTube API Compliance Audit:** required only to get quota above default ("you must first complete an audit"). Form: "YouTube API Services - Audit and Quota Extension Form". Re-request without new audit if audited "within the last 12 months". Periodic audits, appeals form, change-of-control form exist. No timeline stated. (YT:/v3/guides/quota_and_compliance_audits)
- **Private-lock rule is gone:** 2 Nov 2026: "Videos uploaded through the videos.insert method from unverified API projects are no longer restricted to private viewing mode. This change reverses the policy announced on July 28, 2020". Audit page: "you don't need an audit to upload public or unlisted videos within your default quota." (YT:/v3/revision_history ; YT:/v3/guides/quota_and_compliance_audits)
- **Inactivity:** YouTube may revoke credentials or cut quota "if your API Project has been inactive for 90 consecutive days". (YT:/terms/developer-policies, III.D)

### A3. Account identity model
- Stable key is the **channel ID** ("All v3 operations that work with channels use channel IDs exclusively"). Get it with `channels.list(part="id", mine=true)`. (YT:/v3/guides/working_with_channel_ids)
- `channels.list` needs exactly one filter of `forHandle`, `forUsername`, `id`, `managedByMe`, `mine`; `mine=true` returns "channels owned by the authenticated user". Useful parts: `snippet.customUrl` ("@handle or legacy custom URL"), `contentDetails.relatedPlaylists.uploads`, `status.longUploadsStatus` (`allowed` / `eligible` / `disallowed`), `status.isLinked`, `statistics.subscriberCount` (rounded to three significant figures). (YT:/v3/docs/channels/list ; YT:/v3/docs/channels)
- A Google Account with no channel yields `youtubeSignupRequired` (401). Other identity errors: `authenticatedUserNotChannel`, `channelClosed`, `channelSuspended`, `authenticatedUserAccountSuspended`, `unsupportedSupervisedAccount` (all 403). (YT:/v3/docs/errors)
- **Brand Accounts:** the docs acknowledge them ("The request authenticates as a Brand Account while also specifying the onBehalfOfContentOwner parameter"; "A Brand Account may authorize scopes ... if a specified test user manages the Brand Account") but no official page read describes the account/channel picker or states one-token-per-channel. (YT:/v3/docs/errors ; GH:/cloud/answer/15549945) See "not confirmed".
- `onBehalfOfContentOwner` / `onBehalfOfContentOwnerChannel` are "intended exclusively for YouTube content partners". (YT:/v3/docs/videos/insert)
- Analytics addresses a channel as `ids=channel==MINE` or `channel==CHANNEL_ID`; "The user authorizing the request must be the owner of the channel." (YT:/analytics/channel_reports)

### A4. Post types and endpoints
- **Video (long-form and Shorts):** `videos.insert`, `POST https://youtube.googleapis.com/upload/youtube/v3/videos`; "metadata-only requests fail with 400 badRequest". Writable parts: `brandPartner`, `localizations`, `paidProductPlacementDetails`, `recordingDetails`, `snippet`, `status`. Passing `fileDetails`, `processingDetails`, `suggestions` or `topicDetails` in `part` returns 400 `unexpectedPart`. Query param `notifySubscribers` (default `true`). (YT:/v3/docs/videos/insert)
- **Short designation:** no API field. Help Center: for standard channels, "Any videos uploaded on or after [October 15, 2024] with a square or vertical aspect ratio up to three minutes in length will be categorized as Shorts". To avoid it: "use a wider aspect ratio such as 16:9". (GH:/youtube/answer/15424877) "You can upload Short videos with a maximum resolution of 1080p." (GH:/youtube/answer/10059070)
- **Thumbnail:** `thumbnails.set`, `POST https://youtube.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=...`, raw image bytes. Shorts supported since 3 Nov 2026 but "call this method only after the video finishes processing (when processingDetails.processingStatus is succeeded)". Help Center: custom thumbnails need a verified account. (YT:/v3/docs/thumbnails/set ; YT:/v3/revision_history ; GH:/youtube/answer/72431)
- **Playlists:** `playlists.insert`, `playlistItems.insert` (`POST https://youtube.googleapis.com/youtube/v3/playlistItems`, body `snippet.playlistId` + `snippet.resourceId`). (YT:/v3/docs/playlistItems/insert)
- **Captions:** `captions.insert`, `POST https://youtube.googleapis.com/upload/youtube/v3/captions`; file must contain timing; `snippet.videoId`, `snippet.language`, `snippet.name`. (YT:/v3/docs/captions/insert)
- **Community posts: an API exists but is gated.** `posts` resource added 16 Nov 2026: "text-only posts and image posts, which contain 1 to 10 images and optional text". Methods `posts.insert` (`POST https://youtube.googleapis.com/youtube/v3/posts`), `posts.imageUpload` (`POST https://youtube.googleapis.com/upload/youtube/v3/posts/image`), `posts.list`, `posts.update` ("Updates the text of a post"), `posts.delete`. "pilot phase with access limited to select launch partners (approved Google Cloud projects). Broader public API access is planned for General Availability in 2027." "Posts created with this method are public and are published immediately; scheduled posts aren't supported." Scopes: `youtube`, `youtubepartner`, `youtube.force-ssl`. (YT:/v3/docs/posts ; YT:/v3/docs/posts/insert ; YT:/v3/docs/posts/imageUpload ; YT:/v3/revision_history)
- Other post formats (polls, quizzes, video posts) are not in the `posts` resource as documented. (YT:/v3/docs/posts)

### A5. Limits
- `snippet.title`: "maximum length of 100 characters", any UTF-8 except `<` and `>`. If omitted on insert it "defaults to the Slug HTTP header or \"unknown\"". (YT:/v3/docs/videos ; YT:/v3/docs/videos/insert)
- `snippet.description`: "maximum length of 5,000 characters", no `<` `>`. The Required Minimum Functionality page says "YouTube returns an error if the value exceeds 5000 bytes". (YT:/v3/docs/videos ; YT:/terms/required-minimum-functionality)
- `snippet.tags[]`: "maximum total length of 500 characters ... (each single-space separator between tags counts toward the limit, and tags containing spaces count as wrapped in quotation marks, adding 2 characters)"; "tags longer than 100 characters, single-character ASCII or Latin-1 tags, and duplicates are silently dropped without returning an error". (YT:/v3/docs/videos)
- File: "Maximum file size: 256 GiB (about 275 GB)"; MIME `video/*`, `application/octet-stream`. (YT:/v3/docs/videos/insert) Help Center: "256 GB or 12 hours, whichever is less"; default length cap 15 minutes until the account is verified (see `status.longUploadsStatus`). (GH:/youtube/answer/71673)
- Formats (Help Center): .MOV, .MPEG-1, .MPEG-2, .MPEG4, .MP4, .MPG, .AVI, .WMV, .MPEGPS, .FLV, 3GPP, WebM, DNxHR, ProRes, CineForm, HEVC (H.265). (GH:/youtube/troubleshooter/2888402)
- Thumbnail: "Maximum file size: 50 MiB (2 MiB for Movies category videos; minimum 4 bytes)"; `image/jpeg`, `image/png`, `application/octet-stream`; raised from 2MB on 14 Sep 2026. Shorts thumbnails are "center-cropped to a 9:16 portrait aspect ratio (up to 2160px wide and 3840px tall)". (YT:/v3/docs/thumbnails/set ; YT:/v3/docs/thumbnails ; YT:/v3/revision_history)
- Comment text: "1 to 10,000 characters after trimming whitespace". (YT:/v3/docs/commentThreads/insert)
- Caption file: 20 MiB; `snippet.name` up to 150 UTF-8 bytes. (YT:/v3/docs/captions/insert)
- Post image: 16 MiB; JPEG, PNG, GIF, WebP; aspect ratio "Between 2:5 and 5:2"; 1 to 10 images. (YT:/v3/docs/posts/imageUpload)
- `videos.list` / `videos:batchGetStats`: up to 50 IDs per request. (YT:/v3/docs/videos/list ; YT:/v3/docs/videos/batchGetStats)
- Hashtag/mention parsing in title or description is not described in the API reference. See "not confirmed".

### A6. Media flow
- **Resumable protocol:** (1) `POST https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=PARTS` with the video resource as JSON and headers `X-Upload-Content-Length`, `X-Upload-Content-Type`; (2) 200 with `Location:` session URI; (3) `PUT` the bytes; (4) 201 Created with the video resource. On 500/502/503/504 or dropped connection: `PUT` with `Content-Range: bytes */CONTENT_LENGTH`, read `308 Resume Incomplete` + `Range: bytes=0-N`, resume from N+1 with exponential backoff. Chunked mode: "chunk size must be a multiple of 256 KB", same size per chunk except the last; described as "discouraged". Expired session URI => 404, restart from scratch; session lifetime is "finite" (no number given). (YT:/v3/guides/using_resumable_upload_protocol)
- **Status fields:** `status.uploadStatus` in `uploaded`, `processed`, `failed`, `rejected`, `deleted`. `status.failureReason`: `conversion`, `invalidFile`, `emptyFile`, `tooSmall`, `codec`, `uploadAborted`. `status.rejectionReason`: `copyright`, `inappropriate`, `duplicate`, `termsOfUse`, `uploaderAccountSuspended`, `length`, `claim`, `uploaderAccountClosed`, `trademark`, `legal`. (YT:/v3/docs/videos)
- **Processing:** `processingDetails.processingStatus` in `processing`, `succeeded`, `failed`, `terminated`; `processingProgress.partsTotal` / `partsProcessed` / `timeLeftMs` ("designed to be polled"); `processingFailureReason` in `uploadFailed`, `transcodeFailed`, `streamingFailed`, `other`; `thumbnailsAvailability` in `available`, `inProgress`, `notAvailable`. Owner-only; read with `videos.list?part=status,processingDetails&id=...` (1 unit). `suggestions.processingErrors[]` (e.g. `notAVideoFile`, `audioFile`) predicts failure. (YT:/v3/docs/videos ; YT:/v3/docs/videos/list)
- No recommended polling interval is documented.

### A7. Publish semantics
- Upload is synchronous to the point of returning the `Video` resource (`id`) on 201; processing and any rejection are asynchronous (poll A6). (YT:/v3/guides/using_resumable_upload_protocol)
- **Default visibility:** "omitted status.privacyStatus defaults to public"; "Certain uploads might default to private based on creator account settings". (YT:/v3/docs/videos/insert ; YT:/v3/revision_history)
- **Public URL:** the only pattern in the API docs read is `http://www.youtube.com/watch?v=VIDEO_ID` (push-notification feed sample). A `/shorts/` pattern is not documented there. (YT:/v3/guides/push_notifications)
- **Native scheduling:** `status.publishAt` (ISO 8601) "can be set only if the video's privacy status is private and the video has never been published. When calling videos.update to set status.publishAt, you must also set status.privacyStatus to private, even if the video is already private. Scheduling a time in the past publishes the video immediately." Error `invalidPublishAt` (400). (YT:/v3/docs/videos ; YT:/v3/docs/errors) Help Center: with a Community Guidelines strike "your scheduled video won't publish during the penalty period". (GH:/youtube/answer/1270709)
- **Edit:** `videos.update` (`PUT https://youtube.googleapis.com/youtube/v3/videos`), same writable parts as insert. "When updating a part, omitted properties such as snippet.description and snippet.tags are cleared, snippet.defaultAudioLanguage resets to \"en-US\", status.embeddable and status.publicStatsViewable reset to false, status.license resets to youtube". When `snippet` is in `part`, `snippet.title` and `snippet.categoryId` are required. Preserved if omitted: `status.privacyStatus`, `status.selfDeclaredMadeForKids`, `status.containsSyntheticMedia`, `snippet.defaultLanguage`, `recordingDetails.recordingDate`. "Updating snippet.title is blocked while a Title Test & Compare experiment is active." The video file itself cannot be replaced. (YT:/v3/docs/videos/update)
- **Delete:** `videos.delete` (`DELETE .../youtube/v3/videos?id=`), returns 204. (YT:/v3/docs/videos/delete)
- Posts: text editable via `posts.update`; `posts.delete` exists (pilot only). (YT:/v3/docs/posts)

### A8. First comment / replies
- Top-level comment on own video: `commentThreads.insert`, `POST https://youtube.googleapis.com/youtube/v3/commentThreads?part=snippet`, body `snippet.videoId` + `snippet.topLevelComment.snippet.textOriginal`. Scope `youtube.force-ssl`. Cost 50. (YT:/v3/docs/commentThreads/insert ; YT:/v3/determine_quota_cost)
- Reply: `comments.insert`, `POST .../youtube/v3/comments?part=snippet`, body `snippet.parentId` + `snippet.textOriginal`. Scope `youtube.force-ssl`. Cost 50. (YT:/v3/docs/comments/insert ; YT:/v3/determine_quota_cost)
- Errors: `commentTextTooLong`, `commentTextRequired`, `processingFailure` (400), `forbidden`, `ineligibleAccount` (403), `videoNotFound`, `parentCommentNotFound` (404), `mfkWrite` (400, item is made for kids). (YT:/v3/docs/errors)
- UI rule: when adding a comment or reply the client must show the video title, the uploading channel's name, and "clearly identify the YouTube user account to which the comment will be attributed". (YT:/terms/required-minimum-functionality)
- Pinning a comment via API: not found in the pages read.

### A9. Insights
- **Data API (near real time):** `videos.list?part=statistics` returns `viewCount`, `likeCount`, `commentCount` (strings), `dislikeCount` (owner only), `favoriteCount` (always 0). No shares, watch time or impressions. (YT:/v3/docs/videos)
- **`videos:batchGetStats`** (added 3 Jun 2026): `GET https://youtube.googleapis.com/youtube/v3/videos:batchGetStats`, 50 IDs, parts `contentDetails`, `id`, `snippet`, `statistics`; own quota bucket. (YT:/v3/docs/videos/batchGetStats)
- **Analytics API** `GET https://youtubeanalytics.googleapis.com/v2/reports` with `ids`, `startDate`, `endDate`, `metrics`, optional `dimensions`, `filters`, `sort`, `maxResults`. (YT:/analytics/reference/reports/query)
- **Metrics available:** `views`, `engagedViews`, `estimatedMinutesWatched`, `averageViewDuration` (seconds), `averageViewPercentage`, `likes`, `dislikes`, `comments`, `shares`, `subscribersGained`, `subscribersLost`, `videosAddedToPlaylists`, `uniques` (listed in the time-based report), card and annotation metrics, monetary metrics. Core metrics (deprecation-policy protected): `annotationClickThroughRate`, `annotationCloseRate`, `averageViewDuration`, `comments`, `dislikes`, `engagedViews`, `estimatedMinutesWatched`, `estimatedRevenue`, `likes`, `shares`, `subscribersGained`, `subscribersLost`, `viewerPercentage`, `views`. `averageViewPercentage` is not core. (YT:/analytics/metrics ; YT:/analytics/channel_reports)
- **Thumbnail impressions and CTR are not in the Analytics API metric list.** They exist only in the bulk Reporting API "reach reports" added 15 Jan 2026: `channel_reach_basic_a1` (dimensions `date, channel_id, video_id`) and `channel_reach_combined_a1`, metrics `video_thumbnail_impressions`, `video_thumbnail_impressions_ctr`. (YT:/analytics/metrics ; YT:/reporting/v1/reports/channel_reports ; YT:/analytics/revision_history)
- **Per-video filter caveat:** with the `video` dimension/filter, `subscribersGained` "will only include statistics from the specified video's watch page". (YT:/analytics/metrics)
- **Dimensions:** `day`, `month`, `video`, `country`, `province`, `creatorContentType` (`LIVE_STREAM`, `SHORTS`, `STORY`, `VIDEO_ON_DEMAND`; "available for dates beginning January 1, 2019"), `insightTrafficSourceType`, `insightPlaybackLocationType` (now includes `SHORTS_FEED`), `deviceType`, `operatingSystem`, `ageGroup`, `gender`, `subscribedStatus`, `elapsedVideoTimeRatio`. `filters` takes up to 500 video IDs; top-videos report `maxResults` <= 200. (YT:/analytics/dimensions ; YT:/analytics/reference/reports/query ; YT:/analytics/channel_reports)
- **Latency:** "Data processing typically introduces a latency of 48 to 72 hours"; the response is truncated to "the last day for which all requested metrics are fully processed". For real-time counts use `videos.list`. (YT:/analytics/data_model)
- **Thresholding:** demographics, geography and traffic-source detail are withheld below unpublished thresholds; deleted videos vanish from per-video reports. (YT:/analytics/data_model)
- **Lookback:** no general limit is stated; Reporting API files are available 60 days (30 days for historical-data reports). (YT:/reporting/v1/reports)
- **View-count definition changes:** (a) 31 Mar 2025: Shorts views "count the number of times your Short starts to play or replay, with no minimum watch time requirement"; old method kept as `engagedViews` (Analytics API from 30 Apr 2025, bulk reports from 30 Jun 2025). (b) 27 Aug 2026: all formats "count public views the moment a video begins to play". (c) 16 Nov 2026: co-views on TV are included in `viewCount`, `views` and `estimatedMinutesWatched`; `engagedViews` excludes co-views. (YT:/v3/revision_history ; YT:/analytics/revision_history)
- **Storage rules:** authorized statistics may be kept beyond 30 days only if the client re-verifies authorization every 30 days; other API data must be deleted or refreshed after 30 calendar days. No cross-channel aggregation except under one content owner. No derived metrics unless the audited "derived metrics" amendment (from 1 Jun 2026) is accepted. (YT:/terms/developer-policies, III.E ; YT:/terms/derived-metrics-policy)

### A10. Rate limits and quotas
- **Defaults:** "100 search.list calls, 100 videos.insert calls, and 10,000 units per day combined for all other endpoints". "Daily quotas reset at midnight Pacific Time (PT)." "All API requests, including invalid requests, incur a quota cost of at least one point." (YT:/v3/determine_quota_cost)
- **`videos.insert`:** "dedicated Video Uploads quota bucket (1 unit per call, with default limits of 100 uploads per day and 100 per minute per project)". (YT:/v3/docs/videos/insert) History: ~1600 units until 4 Dec 2025, then ~100 units, then own bucket from 1 Jun 2026. (YT:/v3/revision_history)
- **Costs from the shared 10,000:** `videos.update` 50; `videos.delete` 50; `videos.list` 1; `thumbnails.set` 50; `commentThreads.insert` 50; `comments.insert` 50; `playlistItems.insert` 50; `playlists.insert` 50; `captions.insert` 400; `channels.list` 1. (YT:/v3/determine_quota_cost)
- **`videos:batchGetStats`:** own bucket, 1 unit per call, "10,000 calls per day and 600 calls per minute per project". (YT:/v3/docs/videos/batchGetStats)
- **Posts:** `posts.insert` 1 unit against "Post Uploads quota"; `posts.imageUpload` 1 unit against "Post Modifications and Image Uploads quota"; default sizes not stated. (YT:/v3/docs/posts/insert ; YT:/v3/docs/posts/imageUpload)
- **Channel-level caps (not project quota):** `uploadLimitExceeded` "is a YouTube platform restriction and is entirely separate from your Google Cloud project's API quota". Help Center: the limit applies "in a 24-hour period across desktop, mobile, and YouTube API" and "may vary by country/region or channel history"; no number published. (YT:/v3/docs/errors ; GH:/youtube/answer/10383400) Also `uploadRateLimitExceeded` (429) on thumbnails and `rateLimitExceeded` (403) on privacy changes via `videos.update`. (YT:/v3/docs/errors)
- **Analytics API:** "Each API request that you make counts as one unit"; limits are shown only in the Cloud console Quotas panel. (YT:/analytics/data_model)
- **More quota:** Audit and Quota Extension Form; requests are now reviewed per method. (YT:/v3/guides/quota_and_compliance_audits ; YT:/v3/revision_history, 1 Jun 2026)

### A11. Error model
- The errors page lists each error as *Error type (HTTP)* + *Error detail* + description. (YT:/v3/docs/errors)
- **Global:** `quotaExceeded` (403), `rateLimitExceeded` (403), `forbidden` (403), `insufficientPermissions` (403, scopes too narrow), `authTokenExpired` / `expired` (401), `invalidCredentials` / `authError` (401), `loginRequired` (401), `youtubeSignupRequired` (401), `notFound` (404), `conflict` (409), `uploadTooLarge` (413), `backendError` (503).
- **`videos.insert`:** `uploadLimitExceeded` (**400**), `invalidTitle`, `invalidDescription`, `invalidTags`, `invalidCategoryId`, `invalidPublishAt`, `invalidRecordingDetails`, `invalidVideoMetadata`, `defaultLanguageNotSet`, `badRequest` (no media) (all 400); `forbidden` (403, "also returned if uploading is temporarily paused for channel security"), `forbiddenLicenseSetting`, `forbiddenPrivacySetting` (403); `uploadTooLarge` (413); `notImplemented` (501).
- **`videos.update`:** as above plus `videoNotFound` (404), `conflict` (409, retry), `UPDATE_TITLE_NOT_ALLOWED_DURING_TEST_AND_COMPARE` (400), `rateLimitExceeded` (403, privacy changes), `forbiddenPrivacySetting` (403; forced-private or members-only videos need the current `status.privacyStatus` resent).
- **`thumbnails.set`:** `invalidImage`, `mediaBodyRequired` (400); `forbidden` (403; no permission, uploads paused, or "active thumbnail A/B test experiment"); `videoNotFound` (404); `uploadTooLarge` (413); `uploadRateLimitExceeded` (429).
- **Account state:** `authenticatedUserAccountClosed`, `authenticatedUserAccountSuspended`, `channelClosed`, `channelSuspended`, `authenticatedUserNotChannel`, `unsupportedSupervisedAccount` (403).
- **Asynchronous failures** are not HTTP errors: read `status.uploadStatus` = `failed`/`rejected` with `failureReason` / `rejectionReason` (A6).
- **OAuth:** refresh failure returns `invalid_grant`; `error_subtype` (e.g. `invalid_rapt`) distinguishes session-policy expiry from revocation. (GID:/oauth2)

### A12. Versioning and change cadence
- Version is in the path (`/youtube/v3/`, `youtubeanalytics.googleapis.com/v2`, Reporting `v1`); changes are announced by dated entries in the revision histories; reference now uses host `youtube.googleapis.com`. (YT:/v3/revision_history ; YT:/analytics/revision_history)
- **Notice:** for backward-incompatible changes YouTube "will announce such change on the YouTube Developer Site and try to continue to maintain the software code for the impacted version(s) ... for six (6) months". It may otherwise change services "at any time and without notice". ToS changes become effective "no sooner than 30 calendar days after posting". (YT:/terms/api-services-terms-of-service, 2.3, 14.1, 14.2)
- Only "core" Analytics metrics and dimensions are covered by the deprecation policy. (YT:/analytics/metrics)
- **Dated items inside the next 12 months:** `posts` General Availability "planned for ... 2027"; Reporting API `content_owner_active_references_a1` deprecated 15 Jan 2027 (content owners only). No other deprecation is announced in either revision history as read. (YT:/v3/revision_history ; YT:/analytics/revision_history)
- 2026 cadence for reference: 14 dated Data API entries between 1 Jun and 16 Nov 2026. (YT:/v3/revision_history)

### A13. Webhooks / push
- PubSubHubbub via the Google hub `https://pubsubhubbub.appspot.com/subscribe`, `hub.mode=subscribe`, topic `https://www.youtube.com/xml/feeds/videos.xml?channel_id=CHANNEL_ID`. Fires when a channel "uploads a video", "updates a video's title", "updates a video's description". Payload is an Atom `<feed>` with `<yt:videoId>`, `<yt:channelId>`, `<title>`, `<link rel="alternate" href="http://www.youtube.com/watch?v=VIDEO_ID"/>`, `<published>`, `<updated>`. (YT:/v3/guides/push_notifications)
- No push exists for processing completion, scheduled publish, rejection, or comment events in the pages read. Lease duration, `hub.secret` and verification handshake are not described on the YouTube page.

### A14. Policy constraints for the product UI
- **Upload form must let the user set** `snippet.title` (required), `snippet.description` (required), `status.privacyStatus` ("Users must be able to choose whether the uploaded video will be public, private, or unlisted"). "If API Clients allow users to upload content to multiple platforms, users should be able to select and deselect the platforms". (YT:/terms/required-minimum-functionality)
- **`status.selfDeclaredMadeForKids`** (boolean, writable on insert/update); `status.madeForKids` is output-only. Not listed as a required upload field in RMF. (YT:/v3/docs/videos)
- **`status.containsSyntheticMedia`** (boolean): discloses "realistic Altered or Synthetic (A/S) content"; "echoed in write responses, not returned by videos.list". (YT:/v3/docs/videos)
- **`paidProductPlacementDetails.hasPaidProductPlacement`:** since 16 Nov 2026 it "no longer defaults to false"; omit the object and the declaration is unset; set `false` explicitly to declare none. Linking `brandPartner` sets it to `true`. (YT:/v3/revision_history ; YT:/v3/docs/videos)
- **Terms and privacy:** client must link YouTube's ToS (https://www.youtube.com/t/terms), state that users agree to it, link the Google Privacy Policy, and link https://security.google.com/settings/security/permissions in its privacy policy. (YT:/terms/developer-policies, III.A)
- **Consent and revocation:** request only scopes currently used; provide an in-product way to revoke, revoke the token programmatically "right away", delete Authorized Data "within 7 calendar days"; data-deletion requests within 7 calendar days; after revocation from Google's page, delete within 30 calendar days. (YT:/terms/developer-policies, III.D, III.E)
- **Metrics display:** do not replace API data with independently calculated data or derive metrics (unless the derived-metrics amendment applies); label non-YouTube metrics shown beside API data. (YT:/terms/developer-policies, III.E)
- **Branding:** pages showing YouTube content must attribute YouTube per the Branding Guidelines. (YT:/terms/developer-policies, III.F)

### A15. Traps
- A token holding only `youtube.upload` can upload and set thumbnails but cannot call `channels.list`, `videos.list`, `videos.update`, `videos.delete` or post comments. (A1)
- Omitting `status.privacyStatus` now publishes publicly. (A7)
- 100 uploads/day **per project** by default, shared by every tenant; raising it needs the compliance audit. (A10)
- `uploadLimitExceeded` is HTTP 400 and is a per-channel platform cap; `quotaExceeded` is 403 and is the project. (A11)
- `videos.update` wipes omitted fields in any part it names (description, tags; `embeddable` and `publicStatsViewable` reset to false). (A7)
- 100 live refresh tokens per Google Account per client ID; the 101st silently kills the oldest (one user connecting across many workspaces). (A1)
- Invalid requests still cost quota. (A10)
- Description limit is stated as characters in one page and bytes in another. (A5)
- Tags can be dropped silently. (A5)
- `containsSyntheticMedia` cannot be read back with `videos.list`. (A14)
- Shorts have no API flag; a vertical/square video of three minutes or less becomes a Short. A Short over one minute with any active Content ID claim "will be blocked globally". (GH:/youtube/answer/15424877)
- Shorts thumbnail set before processing completes may not apply. (A4)
- Resumable-upload guide uses `www.googleapis.com`; the reference uses `youtube.googleapis.com`. (A6, A4)
- Three view-definition changes in 20 months make historic `views` series discontinuous; `engagedViews` is the stable one. (A9)
- Impressions/CTR need the bulk Reporting API, not `reports.query`. (A9)
- Analytics data lags 48 to 72 hours and silently truncates `endDate`. (A9)
- Title edits fail during Test & Compare; thumbnail sets fail during a thumbnail A/B test. (A11)
- Google wants separate test and production projects; YouTube wants exactly one project per API client; a Testing-status project expires tokens in 7 days. (A2)
- Community posts via API cannot be scheduled and are pilot-only. (A4)
- Service accounts cannot act as a channel. (A1)

---

## B. TikTok (Login Kit OAuth v2, Content Posting API, Display API)

### B1. Auth
- **Flow:** OAuth 2.0 authorization code. Authorize at `https://www.tiktok.com/v2/auth/authorize/` with `client_key`, `scope` (comma-separated), `redirect_uri`, `state`, `response_type=code`, optional `disable_auto_auth` (0/1). Callback returns `code`, `scopes`, `state`, or `error` / `error_description`. (TT:/login-kit-web)
- **Redirect URI rules:** max 10; each < 512 characters; absolute `https`; static (no query parameters); no fragment. (TT:/login-kit-web)
- **Token:** `POST https://open.tiktokapis.com/v2/oauth/token/`, `application/x-www-form-urlencoded`, fields `client_key`, `client_secret`, `code`, `grant_type=authorization_code`, `redirect_uri` (`code_verifier` only for mobile/desktop). Response: `access_token`, `expires_in`, `refresh_token`, `refresh_expires_in`, `open_id`, `scope`, `token_type` ("Always Bearer"). (TT:/oauth-get-a-user-access-token)
- **Refresh:** same URL, `grant_type=refresh_token`, `refresh_token`. **Revoke:** `POST https://open.tiktokapis.com/v2/oauth/revoke/` with `client_key`, `client_secret`, `token`. (TT:/oauth-refresh-a-user-access-token ; TT:/oauth-revoke-a-user-access-token)
- **Lifetimes as now documented (differs from the 24 h / 365 d in the brief):** "Access token | 2 hours | expires_in"; "Refresh token | 180 days | refresh_expires_in"; "valid for 180 days after the initial issuance". (TT:/oauth-user-access-token-management ; TT:/oauth-get-a-user-access-token)
- **Rotation:** "Refresh tokens are rotated: a successful refresh request returns a new refresh_token in place of the one you sent, immediately invalidating the previous token." "If you keep using a refresh token that has been replaced, later refresh requests fail and the user must authorize your app again." (TT:/oauth-refresh-a-user-access-token ; TT:/oauth-user-access-token-management)
- **Inconsistency on the same pages:** the refresh example still shows `"expires_in": 86400` and `"refresh_expires_in": 31536000`, and the App Review FAQ says "User Access Tokens can be extended to a maximum of one year". The management page says to use the returned fields "rather than hard-coding the lifetimes". (TT:/oauth-refresh-a-user-access-token ; TT:/getting-started-faq)
- **Scopes:** publish directly `video.publish` ("Directly post content to a user's TikTok profile"); drafts `video.upload` ("Share content to creator's account as a draft"); read posts and counts `video.list` ("Read a user's public videos on TikTok"); identity `user.info.basic` (open id, avatar, display name), `user.info.profile` (username, bio, profile link, verified), `user.info.stats` (follower, following, likes, video counts). (TT:/tiktok-api-scopes ; TT:/tiktok-api-v2-get-user-info)
- Users "have the rights to only agree to a subset of scopes you requested"; check `scope` in the token response. (TT:/login-kit-manage-user-access-tokens)
- OAuth error body: `error`, `error_description`, `log_id`; values `access_denied`, `invalid_client`, `invalid_grant`, `invalid_request`, `invalid_scope`, `unauthorized_client`, `unsupported_grant_type`, `unsupported_response_type`, `server_error`, `temporarily_unavailable`. (TT:/oauth-error-handling)

### B2. Access gates
- **App review** is required before any production API access ("you will not have access to the APIs until your application has been approved"). Stated duration: "several days to two weeks"; the Developer Guidelines add "We do not provide an official review timeline or any guarantees for approval." Changes to a live app need re-review. (TT:/getting-started-faq ; TT:/our-guidelines-developer-guidelines)
- **Review requirements:** app name that does not reference TikTok or describe the app; fully developed public website (not a landing or login page) with visible Privacy Policy and Terms links; per-product and per-scope explanation; at least one demo video (max 5, 50 MB each) showing every requested product and scope end to end on the real domain; first-time apps must record the demo in a sandbox; "Apps must not be for private or personal use"; "Apps that are still in development or testing will not be approved". (TT:/app-review-guidelines)
- **Sandbox:** up to 5 sandboxes, up to 10 target-user accounts; "Sandbox mode does not offer access to Content Posting API for public videos". (TT:/add-a-sandbox)
- **Direct Post configuration** must be enabled on the Content Posting API product, and `video.publish` approved. (TT:/content-posting-api-get-started)
- **Separate Content Posting audit.** Until audited: "User cap: Unaudited API Clients can allow up to 5 users to post in a 24 hour window. All user accounts using the API client to post must be set to private at the time of posting." "Private Viewership: Unaudited API Clients can only post contents in SELF_ONLY viewership." To go public later the owner must make the account public and change each post to "Everyone". (TT:/content-sharing-guidelines)
- **Caps that survive the audit:** "a 24-hour active creator cap for each API client based on the usage estimates provided in the audit application form"; per-creator posting cap (B10). Increase of the active user cap is by Support form, production apps only. (TT:/content-sharing-guidelines ; TT:/getting-started-faq)
- **Use-case gate:** not acceptable: "An app that copies arbitrary contents from other platforms to TikTok" and "A utility tool to help upload contents to the account(s) you or your team manages". (TT:/content-sharing-guidelines)
- **URL ownership for `PULL_FROM_URL`:** verify a Domain (DNS signature; covers that host and its subdomains, not parent domains) or a URL prefix (`https://` + host + path + `/`; signature file upload; exact-prefix match). URL must be `https`, must not redirect ("URLs that return HTTP 3xx are considered invalid"), host must not be an IP, and must stay reachable for the download, which "times out one hour after the download task is initiated". Unverified => `url_ownership_unverified` (403). (TT:/content-posting-api-media-transfer-guide ; TT:/getting-started-create-an-app)
- For apps created after 9 Sep 2024, all configured URLs (privacy policy, terms, etc.) also need verification. (TT:/getting-started-create-an-app ; TT:/changelog)

### B3. Account identity model
- `open_id`: "The unique identification of the user in the current application"; returned in every token response. `union_id`: "unique identification of the user across different apps for the same developer". Both under `user.info.basic`. (TT:/tiktok-api-v2-get-user-info)
- `GET https://open.tiktokapis.com/v2/user/info/?fields=...`: `open_id`, `union_id`, `avatar_url`, `avatar_url_100`, `avatar_large_url`, `display_name` (basic); `bio_description`, `profile_deep_link`, `is_verified`, `username` (profile); `follower_count`, `following_count`, `likes_count`, `video_count` (stats). (TT:/tiktok-api-v2-get-user-info)
- **Creator info:** `POST https://open.tiktokapis.com/v2/post/publish/creator_info/query/`, scope `video.publish`, no body. Returns `creator_avatar_url` (TTL 2 hours), `creator_username`, `creator_nickname`, `privacy_level_options` (public account: `PUBLIC_TO_EVERYONE`, `MUTUAL_FOLLOW_FRIENDS`, `SELF_ONLY`; private account: `FOLLOWER_OF_CREATOR`, `MUTUAL_FOLLOW_FRIENDS`, `SELF_ONLY`), `comment_disabled`, `duet_disabled`, `stitch_disabled`, `max_video_post_duration_sec`. Must be called fresh each time the post screen renders. (TT:/content-posting-api-reference-query-creator-info)
- One token maps to one TikTok account; no page-or-channel layer is documented.

### B4. Post types and endpoints
- **Video, direct post:** `POST https://open.tiktokapis.com/v2/post/publish/video/init/`, scope `video.publish`. Body `post_info` {`privacy_level` (required), `title`, `disable_duet`, `disable_stitch`, `disable_comment`, `video_cover_timestamp_ms`, `brand_content_toggle`, `brand_organic_toggle`, `is_aigc`} + `source_info` {`source` = `FILE_UPLOAD` | `PULL_FROM_URL`, `video_url` or `video_size` + `chunk_size` + `total_chunk_count`}. Returns `publish_id` (max 64 chars) and, for file upload, `upload_url` (max 256 chars, "valid for one hour"). (TT:/content-posting-api-reference-direct-post)
- **Video, upload to inbox (draft):** `POST https://open.tiktokapis.com/v2/post/publish/inbox/video/init/`, scope `video.upload`. Body is `source_info` only (no caption or settings). The user "must click on inbox notifications to continue the editing flow in TikTok and complete the post". (TT:/content-posting-api-reference-upload-video)
- **Photo post (carousel), both modes:** `POST https://open.tiktokapis.com/v2/post/publish/content/init/`, scope `video.publish` or `video.upload`. Body `media_type` = `PHOTO` ("Currently only PHOTO is allowed"), `post_mode` = `DIRECT_POST` | `MEDIA_UPLOAD`, `post_info` {`title`, `description`, `privacy_level` (required for direct post), `disable_comment`, `auto_add_music`, `brand_content_toggle`, `brand_organic_toggle`}, `source_info` {`source` ("Only PULL_FROM_URL is allowed"), `photo_images` (list), `photo_cover_index` (0-based)}, top-level `is_aigc`. `MEDIA_UPLOAD` needs the user's TikTok app version >= 31.8 or `app_version_check_failed` (400). (TT:/content-posting-api-reference-photo-post)
- **Status:** `POST https://open.tiktokapis.com/v2/post/publish/status/fetch/` (B6). **Cancel a URL pull:** `POST https://open.tiktokapis.com/v2/post/publish/cancel/`. (TT:/content-posting-api-reference-get-video-status ; TT:/content-posting-api-media-transfer-guide)
- **Not in the documented request schemas:** scheduled publish time, sound/music selection for video (only `auto_add_music` for photos), location, cover image upload (frame timestamp only), stories, LIVE, text posts, playlists, comments. (TT:/content-posting-api-reference-direct-post ; TT:/content-posting-api-reference-photo-post)
- The scopes reference lists `video.manage`, `video.collab` and `discovery.cml.read` (Commercial Music Library) with no "Target APIs" and no reference pages (B7). (TT:/tiktok-api-scopes)

### B5. Limits
- **Video caption** (`post_info.title`): "maximum length is 2200 in UTF-16 runes"; "Hashtags (#) and mentions (@) will be matched, or deliminated by spaces or new lines." (TT:/content-posting-api-reference-direct-post)
- **Photo post:** `title` max "90 in UTF-16 runes"; `description` max "4000 in UTF-16 runes"; `photo_images` "up to 35 photo content URLs". (TT:/content-posting-api-reference-photo-post)
- **Video file:** formats MP4 (recommended), WebM, MOV; codecs H.264 (recommended), H.265, VP8, VP9; 23 to 60 FPS; "Minimum of 360 pixels for both height and width", "Maximum of 4096 pixels for both height and width"; "Maximum of 4GB". Upload `Content-Type` one of `video/mp4`, `video/quicktime`, `video/webm`. No aspect-ratio rule is stated. (TT:/content-posting-api-media-transfer-guide)
- **Duration:** "All TikTok creators can post 3-minute videos, while some have access to post 5-minute or 10-minute videos"; longest via API is 10 minutes; enforce per creator with `max_video_post_duration_sec`. Minimum duration not stated. (TT:/content-posting-api-media-transfer-guide)
- **Images:** WebP, JPEG; "Maximum 1080p"; "Maximum of 20MB for each image". PNG is not listed. (TT:/content-posting-api-media-transfer-guide)
- Reading back: Video Object says `title` and `video_description` "Max length: 150". (TT:/tiktok-api-v2-video-object)

### B6. Media flow
- **`FILE_UPLOAD`:** `PUT {upload_url}` (use the entire URL with its query string) with `Content-Type`, `Content-Length`, `Content-Range: bytes {FIRST_BYTE}-{LAST_BYTE}/{TOTAL_BYTE_LENGTH}`. Rules: `total_chunk_count` = `video_size` / `chunk_size` rounded down; "Each chunk must be at least 5 MB but no greater than 64 MB, except for the final chunk, which can be greater than chunk_size (up to 128 MB)"; files under 5 MB go whole; files over 64 MB must be chunked; 1 to 1000 chunks; "File chunks must be uploaded sequentially". Responses: 206 PartialContent, 201 Created (all parts in), 400, 403 ("upload_url has expired"), 404, 416 (range mismatch), 5xx (retry chunk). (TT:/content-posting-api-media-transfer-guide)
- **`PULL_FROM_URL`:** TikTok downloads from the verified URL ("ingress bandwidth ... can reach 100 Mbps"), one-hour timeout. Guidelines: if the file is already on your servers "do not use FILE_UPLOAD; use PULL_FROM_URL instead". (TT:/content-posting-api-media-transfer-guide ; TT:/content-sharing-guidelines)
- **Status fetch:** body `{"publish_id": ...}`; scope `video.upload`/`video.publish`. `data.status` in `PROCESSING_UPLOAD` (file upload only), `PROCESSING_DOWNLOAD` (URL pull only), `SEND_TO_USER_INBOX` (draft delivered), `PUBLISH_COMPLETE` (direct post is posted, or the user posted the draft), `FAILED`. Other fields: `fail_reason`, `publicaly_available_post_id` (list<int64>; spelled this way), `uploaded_bytes`, `downloaded_bytes`. (TT:/content-posting-api-reference-get-video-status)
- **`fail_reason` values:** `file_format_check_failed`, `duration_check_failed`, `frame_rate_check_failed`, `picture_size_check_failed`, `internal` (retryable), `video_pull_failed`, `photo_pull_failed` (retry if the URL is valid), `publish_cancelled`, `auth_removed` (do not retry), `spam_risk_too_many_posts`, `spam_risk_user_banned_from_posting` (do not retry), `spam_risk_text` (do not retry), `spam_risk` (do not retry). (TT:/content-posting-api-reference-get-video-status)
- **Timing:** processing 512 MB "Less than half a minute", 1 GB "About one minute", 4 GB "More than two minutes"; moderation "usually finishes within one minute", "may take a few hours"; no time limit is guaranteed. (TT:/content-posting-api-reference-get-video-status)

### B7. Publish semantics
- Asynchronous. Init returns only `publish_id` (prefixes seen in examples: `v_pub_file~v2-1.`, `v_pub_url~v2.`, `v_inbox_file~v2.`, `v_inbox_url~v2.`, `p_pub_url~v2.`). (TT:/content-posting-api-get-started)
- **Post id:** "developers are not provided with the post_id until [moderation] is complete"; `publicaly_available_post_id` is "returned only if the post is published for public viewership and has been approved". A private (`SELF_ONLY`) post never yields a post id through this field. One draft can produce several posts. (TT:/content-posting-api-reference-get-video-status)
- **Public URL:** not constructed from the post id in the Content Posting docs; read `share_url` ("A shareable link for this TikTok video") via `/v2/video/query/` (scope `video.list`). Embed docs show the shape `https://www.tiktok.com/@scout2015/video/6718335390845095173`. (TT:/tiktok-api-v2-video-object ; TT:/embed-videos)
- **Native scheduling:** none. No schedule field exists in `video/init`, `inbox/video/init` or `content/init`. (TT:/content-posting-api-reference-direct-post ; TT:/content-posting-api-reference-upload-video ; TT:/content-posting-api-reference-photo-post)
- **Edit/delete after publishing:** no Content Posting endpoint. The scopes reference defines `video.manage`: "inspect editable post elements, edit published posts, check edit status, and delete published posts"; consent text: "view, edit and delete any post on your TikTok account, including posts created in TikTok or through other apps. Deleted posts can be restored in TikTok within 30 days." No endpoint documentation for it exists in the doc tree. (TT:/tiktok-api-scopes)
- **Cancel in flight:** `/v2/post/publish/cancel/` best-effort for URL pulls; `publish_not_cancellable` (400) once final. (TT:/content-posting-api-media-transfer-guide)

### B8. First comment / replies
- No comment-write endpoint is documented on developers.tiktok.com. The only creator-side control is `disable_comment` at post time. Research Tools can read public comments but are closed to commercial users. (TT:/content-posting-api-reference-direct-post ; TT:/about-research-api ; TT:/research-api-faq)

### B9. Insights
- **Display API** `POST https://open.tiktokapis.com/v2/video/list/?fields=...` (body `cursor` = UTC ms timestamp, `max_count` default 10, max 20; "public TikTok video posts, sorted by create_time in descending order") and `POST https://open.tiktokapis.com/v2/video/query/?fields=...` (body `filters.video_ids`, up to 20; verifies ownership). Scope `video.list`. (TT:/tiktok-api-v2-video-list ; TT:/tiktok-api-v2-video-query)
- **Fields:** `id`, `create_time`, `cover_image_url` (TTL 6 hours), `share_url`, `video_description`, `duration`, `height`, `width`, `title`, `embed_html`, `embed_link`, `like_count` (int32), `comment_count` (int32), `share_count` (int32), `view_count` (int64), `is_aigc`. (TT:/tiktok-api-v2-video-object ; TT:/tiktok-api-v2-video-query)
- **Not available here:** watch time, average watch time, completion rate, reach, impressions, saves/favorites, traffic sources, follower demographics, per-day series. Account level gives only `follower_count`, `following_count`, `likes_count`, `video_count` (`user.info.stats`). Only public videos are listed. (TT:/tiktok-api-v2-video-object ; TT:/tiktok-api-v2-get-user-info)
- **Research Tools:** adds `favorites_count`, `voice_to_text`, etc. on public videos, but: client access token, non-profit researchers only ("I am a creator, advertiser, or commercial user. Am I eligible ...? No."); 1000 requests/day; "New videos take up to 48 hours to be added to the search engine, and statistics such as view count and follower count can take up to 10 days to update." (TT:/research-api-faq ; TT:/research-api-specs-query-videos)
- **TikTok API for Business (separate platform, business-api.tiktok.com):** official pages would not render for reading; see "not confirmed". Developers FAQ only says marketing APIs live at TikTok for Business. (TT:/getting-started-faq)
- Latency of Display API counters is not stated.

### B10. Rate limits and quotas
- Per user access token: `/v2/post/publish/creator_info/query/` 20 requests per minute; `/v2/post/publish/video/init/` 6 per minute; `/v2/post/publish/inbox/video/init/` 6 per minute; `/v2/post/publish/content/init/` 6 per minute; `/v2/post/publish/status/fetch/` 30 per minute. (TT:/content-posting-api-reference-query-creator-info ; TT:/content-posting-api-reference-direct-post ; TT:/content-posting-api-reference-upload-video ; TT:/content-posting-api-reference-photo-post ; TT:/content-posting-api-reference-get-video-status)
- `/v2/user/info/`, `/v2/video/query/`, `/v2/video/list/`: 600 each, "one minute sliding window"; over => HTTP 429 `rate_limit_exceeded`. The table does not say whether 600 is per app or per user. Increases via Support. (TT:/tiktok-api-v2-rate-limit)
- **Per-creator daily post cap:** "typically around 15 posts per day/ creator account" in a 24-hour window, varies by creator, "shared across all API Clients using Direct Post". (TT:/content-sharing-guidelines)
- **Pending drafts:** "There may be at most 5 pending shares within any 24-hour period" => `spam_risk_too_many_pending_share` (403). (TT:/content-posting-api-reference-upload-video)
- **Client-level:** active-creator cap per 24 hours from the audit form (`reached_active_user_cap`); unaudited clients 5 posting users per 24 hours. (TT:/content-sharing-guidelines)

### B11. Error model
- **Envelope:** every response has `error` {`code`, `message`, `log_id`}; success is `"code": "ok"`; data in `data`. Tables label the field `logid`, examples use `log_id`. (TT:/tiktok-api-v2-error-handling ; TT:/content-posting-api-reference-direct-post)
- **Generic v2 codes:** `access_token_invalid` (401), `scope_not_authorized` (401), `rate_limit_exceeded` (429), `invalid_params` (400), `invalid_file_upload` (400), `scope_permission_missed` (400), `internal_error` (500). (TT:/tiktok-api-v2-error-handling)
- **Init endpoints:** 400 `invalid_param` (singular here), `app_version_check_failed` (photo `MEDIA_UPLOAD`); 403 `spam_risk_too_many_posts` ("daily post cap from the API is reached for the current user"), `spam_risk_user_banned_from_posting`, `spam_risk_too_many_pending_share`, `reached_active_user_cap` ("daily quota for active publishing users from your client is reached"), `unaudited_client_can_only_post_to_private_accounts`, `url_ownership_unverified`, `privacy_level_option_mismatch` ("Occurances of this error for product-use applications suggest violations to TikTok's product-use guidance"); 401 `access_token_invalid`, `scope_not_authorized`; 429 `rate_limit_exceeded`; 5xx retry. (TT:/content-posting-api-reference-direct-post ; TT:/content-posting-api-reference-photo-post ; TT:/content-posting-api-reference-upload-video)
- **Creator info:** the table lists `spam_risk_too_many_posts`, `spam_risk_user_banned_from_posting` and `reached_active_user_cap` under HTTP status "200 (intentional)". (TT:/content-posting-api-reference-query-creator-info)
- **Status/cancel:** `invalid_publish_id` (400), `token_not_authorized_for_specified_publish_id` (400), `publish_not_cancellable` (400). (TT:/content-posting-api-reference-get-video-status ; TT:/content-posting-api-media-transfer-guide)
- **Asynchronous failures** arrive as `status: FAILED` + `fail_reason` (B6) or the `post.publish.failed` webhook. Do-not-retry set: `auth_removed`, `spam_risk_user_banned_from_posting`, `spam_risk_text`, `spam_risk`. Retryable: `internal`, `video_pull_failed`, `photo_pull_failed`. (TT:/content-posting-api-reference-get-video-status)
- **Upload PUT:** plain HTTP 201 / 206 / 400 / 403 / 404 / 416 / 5xx, no JSON envelope described. (TT:/content-posting-api-media-transfer-guide)

### B12. Versioning and change cadence
- Version in path (`/v2/`), host `open.tiktokapis.com`; v1 endpoints archived as "Legacy". (TT:/tiktok-api-v2-introduction)
- Changelog exists but "is not an exhaustive list of all changes"; latest entry 25 Aug 2026; the last Content Posting entry is 3 Nov 2023 (photo support). The token-lifetime change and the `video.manage` scope are not in it. (TT:/changelog)
- **Notice:** "You will be given notice when backward incompatible changes are made to our APIs" (no period stated); "TikTok reserves the right to deprecate APIs and SDKs." Developer Terms (last modified Dec 26, 2025): TikTok "may suspend or terminate some or all TikTok Developer Services at any time with or without notice". (TT:/our-guidelines-developer-guidelines ; https://www.tiktok.com/legal/page/global/tik-tok-developer-terms-of-service/en)
- No deprecation dated within the next 12 months appears in the changelog. (TT:/changelog)

### B13. Webhooks
- Callback URL is configured per app in the Developer Portal; "By default, you are subscribed to all events". Must be HTTPS and return 200 immediately; retries "for up to 72 hours using exponential backoff"; at-least-once delivery, so handlers must be idempotent. (TT:/webhooks-overview ; TT:/webhooks-events)
- **Envelope:** `client_key`, `event`, `create_time` (UTC epoch seconds), `user_openid`, `content` ("A serialized JSON string"). (TT:/webhooks-events)
- **Signature:** header `TikTok-Signature: t=<timestamp>,s=<signature>`; HMAC-SHA256 with `client_secret` over `<t>.<raw body>`; reject stale timestamps. (TT:/webhooks-verification)
- **Posting events (values inside `content`):** `post.publish.failed` (`publish_id`, `reason`, `publish_type`); `post.publish.complete` (`publish_id`, `publish_type`); `post.publish.inbox_delivered` (`publish_id`, `publish_type`; only `INBOX_SHARE`); `post.publish.publicly_available` (`publish_id`, `post_id`, `publish_type`); `post.publish.no_longer_publicaly_available` (`publish_id`, `post_id`, `publish_type`; spelled this way). `publish_type` is `INBOX_SHARE` for the upload endpoints. No example payloads are given for these. (TT:/content-posting-api-reference-get-video-status)
- **`authorization.removed`:** `content` = `{"reason": n}`: 0 Unknown, 1 User disconnects from TikTok app, 2 User's account got deleted, 3 User's age changed, 4 User's account got banned, 5 Developer revoke authorization. Token is already revoked on receipt. (TT:/webhooks-events)
- Legacy Video Kit events `video.upload.failed`, `video.publish.completed` carry `share_id`. (TT:/webhooks-events)

### B14. Policy constraints (Content Sharing Guidelines, in full)
Source for all of B14: TT:/content-sharing-guidelines (last updated November 30, 2026).
- **No added branding:** apps "should not superimpose or otherwise include any brand name, logo, watermark, other promotional branding, link or promotional text, on or in any content which is shared to TikTok".
- **1. Creator info on the post screen:** fetch the latest creator info when rendering; "The upload page must display the creator's nickname"; if creator info says the creator cannot post now, stop and prompt to try later; check video duration against `max_video_post_duration_sec`.
- **2a. Title** must be user-editable.
- **2b. Privacy:** options must follow `privacy_level_options`; "Users must manually select the privacy status from a dropdown and there should be no default value."
- **2c. Interactions:** "Allow Comment, Duet, and Stitch"; if creator info reports one disabled, "your UX must disable and grey out the checkbox"; "Users must manually turn on these interaction settings and none should be checked by default"; photo posts show only "Allow Comment".
- **Consent line before the publish button:** "By posting, you agree to TikTok's Music Usage Confirmation".
- **3a. Commercial content disclosure:** a toggle, "turned off by default". When on, show checkboxes "Your brand" and "Branded content" (multi-select). "Your Brand" => Brand Organic, prompt: "Your photo/video will be labeled as 'Promotional content'". "Branded Content" => prompt: "Your photo/video will be labeled as 'Paid partnership'". Both => "Your photo/video will be labeled as 'Paid partnership'". If the toggle is on with nothing selected, disable publish and show on hover: "You need to indicate if your content promotes yourself, a third party, or both." Maps to `brand_organic_toggle` and `brand_content_toggle`.
- **3b. Privacy interplay:** Branded Content cannot be private. Either disable "Branded Content" when "only me" is chosen, or switch visibility to public and tell the user; if branded content is already checked, disable "only me" with hover text "Branded content visibility cannot be set to private."
- **4. Declaration text:** only "Your Brand": "By posting, you agree to TikTok's Music Usage Confirmation." Only "Branded Content" or both: "By posting, you agree to TikTok's Branded Content Policy and Music Usage Confirmation."
- **5. User control:** show "a preview of the to-be-posted content"; no promotional watermarks/logos; preset text and hashtags must be editable; "only start sending content materials to TikTok after the user has expressly consent to the upload"; tell users it "may take a few minutes for the content to process and be visible on their profile"; poll status or handle webhooks so users see post status.
- **Intended use:** authentic creators posting original content; not internal or private tools.
- **Technical:** keep `client_secret` confidential, never in open-source projects; prefer `PULL_FROM_URL` for server-held media.
- **AI label:** `is_aigc` (bool) "Set to true if the video is AI generated content"; adds the "Creator labeled as AI-generated" tag. The guidelines page does not mandate a UI control for it. (TT:/content-posting-api-reference-direct-post)
- **Draft flow:** tell users they must open the TikTok inbox notification to finish the post. (TT:/content-posting-api-reference-upload-video)

### B15. Traps
- Token lifetimes on the docs changed to 2 h / 180 d with refresh-token rotation; a lost refresh response or two workers refreshing concurrently strands the account. Examples and FAQ still show the old numbers. (B1)
- `creator_info/query` needs `video.publish`; a draft-only (`video.upload`) integration has no documented way to call it. (B3)
- Unaudited clients fail unless the creator's account is private, and can only post `SELF_ONLY`. (B2)
- Private posts never return a post id from the status endpoint. (B7)
- `privacy_level` has no safe default: it must match the creator's current options or the call fails with `privacy_level_option_mismatch`, which TikTok treats as a compliance signal. (B11)
- `PUBLISH_COMPLETE` for a draft means the user finished posting in the app, possibly never. (B6)
- Photo posts cannot be file-uploaded; every image URL must be on a verified domain or prefix, with no redirects (signed CDN URLs on another host fail). (B4, B2)
- `is_aigc` sits inside `post_info` for video but at the top level for photos; the photo page writes the enum as "DIRECT POST" in prose and `DIRECT_POST` in the example. (B4)
- Doc typos are part of the wire format: `publicaly_available_post_id`, `post.publish.no_longer_publicaly_available`. (B6, B13)
- The 15-posts/day cap is per creator across all third-party apps, so another tool can exhaust it. (B10)
- Creator-info "cannot post" conditions come back with HTTP 200. (B11)
- Chunk count is a floor division; the last chunk absorbs the remainder (up to 128 MB); chunks cannot be parallelised. (B6)
- `upload_url` and URL pulls both die after one hour. (B4, B6)
- No scheduling, no edit, no delete, no comment in the documented Content Posting surface; all scheduling is the client's job. (B7, B8)
- Display API exposes four counters only, public videos only. (B9)
- The `post.publish.*` events are documented only on the status page, not on the Webhooks Events page. (B13)
- "Launch Your App to U.S. Users" (last updated October 8, 2026) requires a U.S. launch approval request and possibly a third-party risk questionnaire for apps listing the U.S. as a target region; the companion process page speaks only of mini games and mini dramas. (TT:/launch-your-app-to-us-users ; TT:/us-launch-approval-process)

---

## What I could not confirm

**YouTube / Google**
1. Fixed access-token lifetime (commonly 3600 s): the page only defines `expires_in` and shows `3920`.
2. Which YouTube scopes are classified "sensitive" versus "restricted": no public page read lists them per scope; the only statement is that "deleting a YouTube video" is an example of a sensitive scope. The classification is shown in the Cloud Console.
3. Brand Account / multi-channel behaviour during OAuth (account chooser, one token per channel): not described on any official page read.
4. JSON envelope of Data API errors (`error.errors[].reason` etc.): the errors page gives types and details as tables only.
5. Public URL form for Shorts (`/shorts/ID`) and `youtu.be`: not in the API docs read.
6. How hashtags and @mentions in title/description are parsed, and any hashtag count limit: not in the API reference.
7. Numeric per-channel daily upload limit: Help Center confirms it exists, gives no number.
8. YouTube Analytics API quota numbers (per day / per minute): docs point to the Cloud Console only.
9. Analytics API historical lookback limit: none stated.
10. Compliance-audit turnaround time: none stated.
11. Default sizes of the "Post Uploads" and "Post Modifications and Image Uploads" quota buckets, and how to join the `posts` pilot.
12. Resumable session URI lifetime (docs say only "finite"); recommended polling interval for processing.
13. PubSubHubbub lease length, `hub.secret` and verification handshake: not on the YouTube page.
14. Whether a comment can be pinned by API: not found.
15. Minimum video duration/resolution and aspect-ratio thresholds for Shorts beyond "square or vertical" and "up to three minutes".
16. Whether `uploadType=resumable` on `www.googleapis.com` and `youtube.googleapis.com` are interchangeable: the two pages simply differ.

**TikTok**
17. Which token lifetime is actually in force: the pages state 2 hours / 180 days (updated November 30, 2026) while their own example and the FAQ still show 86400 s / 31536000 s / "one year". Read `expires_in` and `refresh_expires_in` at runtime.
18. Endpoints, request schemas and availability for `video.manage` (edit, edit status, delete) and `video.collab`: scope definitions exist, no reference pages.
19. Content Posting audit: application form fields, review timeline, and how the active-creator cap is sized.
20. Whether the 600/min Display API limit is per app or per user.
21. Data latency of `view_count`, `like_count`, `comment_count`, `share_count` in the Display API.
22. TikTok API for Business (Accounts API): the official pages at business-api.tiktok.com are client-rendered and returned only a title to every fetch. Search-engine snippets of those official pages (not read directly) indicate `/business/video/list/` with `video.insights` fields such as `total_time_watched`, `full_video_watched_rate`, `reach`, `audience_genders`, `impression_sources`, and "24-48 hours (UTC Time)" latency, plus comment endpoints. Treat as unverified.
23. Developer reports (third-party connector docs surfaced by search, not official): TikTok insights require at least 100 followers; some video metrics are lifetime-only.
24. Whether the U.S. launch approval process applies to Login Kit / Content Posting API clients or only to TikTok Minis.
25. Minimum video duration, aspect-ratio constraints and PNG support for the Content Posting API: not stated (only WebP and JPEG are listed for images).
26. Example payloads for the `post.publish.*` webhooks, and whether `content` carries `publish_type` on every event.
27. Whether `brand_content_toggle` / `brand_organic_toggle` are strictly required on video direct post: the table's merged cells are ambiguous (the photo table marks both "true").
28. Any native scheduling outside the documented schema: none documented; absence is inferred from the request schemas.
