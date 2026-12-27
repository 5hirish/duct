"use client";

// Connector and provider marks, in one place.
//
// Local files, not hot-linked: the grid renders eleven of these on first paint,
// and a card whose logo is a broken image is a card that looks broken.
//
// Every mark is the owner's own, never a redrawing and never recoloured:
// Google's product icons and its Gemini sparkle from its gstatic CDN,
// Microsoft's Clarity logo from its own static host, GrowthBook's logomark from
// its repository, and the rest from Simple Icons, which traces each brand from
// its owner's assets. A hand-drawn stand-in for a brand is a trademark problem,
// however close it looks. `app/brand-marks.json` records where each one came
// from, and `npm run check:brand` fails a mark that is not in it or that has
// changed since: adding or replacing one means naming the owner's source.
//
// The one-colour marks (OpenAI, Anthropic, OpenRouter, xAI, Ollama, GitHub) are
// inline rather than files because they draw in `currentColor`: an `<img>` has
// no CSS context to inherit the theme from, so a black mark would stay black
// on the dark theme's dark tile. That is each owner's own rule for its mark
// (dark on light, light on dark), which a fixed fill cannot follow.
//
// The alt text is a product name and goes through the catalogue anyway: some
// of these are localised by their owners ("Google 広告"), and the ones that are
// not cost a translator one glance to leave alone.

import { useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { Bot, Server } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * What each mark is called. One map, because the name is needed twice — as the
 * logo's alt text and as the word beside it wherever a connector is named in
 * prose (the transcript's activity rows do both).
 */
export const CONNECTOR_NAMES = {
  google_ads: msg`Google Ads`,
  gsc: msg`Google Search Console`,
  ga4: msg`Google Analytics`,
  gtm: msg`Google Tag Manager`,
  meta_ads: msg`Meta Ads`,
  stripe: msg`Stripe`,
  apple_ads: msg`Apple Search Ads`,
  revenuecat: msg`RevenueCat`,
  openai_ads: msg`OpenAI Ads`,
  hubspot: msg`HubSpot`,
  mixpanel: msg`Mixpanel`,
  clarity: msg`Microsoft Clarity`,
  growthbook: msg`GrowthBook`,
  github: msg`GitHub`,
  rss: msg`RSS and Atom feeds`,
  zernio: msg`Zernio`,
  post_bridge: msg`PostBridge`,
  apify: msg`Apify`,
  anthropic: msg`Anthropic`,
  openai: msg`OpenAI`,
  gemini: msg`Google Gemini`,
  openrouter: msg`OpenRouter`,
  xai: msg`xAI`,
  ollama: msg`Ollama`,
  compatible: msg`Bring your own provider`,
};

/** A connector's name in the interface language, or its id where the map has
 *  none: for a card that knows which connector but was not handed its label. */
export function connectorLabel(i18n, id) {
  return CONNECTOR_NAMES[id] ? i18n._(CONNECTOR_NAMES[id]) : id || "";
}

// A one-colour mark is drawn in the page's ink, not in whatever colour the
// box around it sets for its text: a tile's muted grey made OpenAI's mark a
// grey one, which is a recolouring like any other.
const INK = "text-foreground";

function Img({ src, alt, className }) {
  const { i18n } = useLingui();
  return <img src={src} alt={i18n._(alt)} width="24" height="24" loading="lazy" decoding="async" className={className} />;
}

export function OpenAiMark() {
  const { t } = useLingui();
  return (
    <svg viewBox="0 0 24 24" role="img" aria-label={t`OpenAI`} fill="currentColor" className={INK}>
      <path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z" />
    </svg>
  );
}

// Anthropic's mark from Simple Icons, inline for the OpenAI reason. It was a
// file filled with Claude's orange, which is another product's colour:
// Anthropic draws its own mark in one ink, dark on light and light on dark.
export function AnthropicMark() {
  const { t } = useLingui();
  return (
    <svg viewBox="0 0 24 24" role="img" aria-label={t`Anthropic`} fill="currentColor" className={INK}>
      <path d="M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z" />
    </svg>
  );
}

export function OpenRouterMark() {
  const { t } = useLingui();
  return (
    <svg viewBox="0 0 24 24" role="img" aria-label={t`OpenRouter`} fill="currentColor" className={INK}>
      <path d="M16.778 1.844v1.919q-.569-.026-1.138-.032-.708-.008-1.415.037c-1.93.126-4.023.728-6.149 2.237-2.911 2.066-2.731 1.95-4.14 2.75-.396.223-1.342.574-2.185.798-.841.225-1.753.333-1.751.333v4.229s.768.108 1.61.333c.842.224 1.789.575 2.185.799 1.41.798 1.228.683 4.14 2.75 2.126 1.509 4.22 2.11 6.148 2.236.88.058 1.716.041 2.555.005v1.918l7.222-4.168-7.222-4.17v2.176c-.86.038-1.611.065-2.278.021-1.364-.09-2.417-.357-3.979-1.465-2.244-1.593-2.866-2.027-3.68-2.508.889-.518 1.449-.906 3.822-2.59 1.56-1.109 2.614-1.377 3.978-1.466.667-.044 1.418-.017 2.278.02v2.176L24 6.014Z" />
    </svg>
  );
}

// GitHub's own mark (Primer Octicons' `mark-github`, MIT), which GitHub's logo
// guidelines allow for naming an integration. Inline for the OpenAI reason: it
// is one colour, and as a file it would be a black cat on the dark tile.
export function GitHubMark() {
  const { t } = useLingui();
  return (
    // A size of its own, as Img has: where a stylesheet is late or stale (the
    // desktop dev window keeps one across hot updates), a bare SVG in a flex
    // box drew nothing and left an empty tile.
    <svg viewBox="0 0 16 16" width="24" height="24" role="img" aria-label={t`GitHub`} fill="currentColor" className={INK}>
      <path
        fillRule="evenodd"
        d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"
      />
    </svg>
  );
}

// xAI's own mark, as LobeHub's icon set (MIT) carries it, unedited. One colour,
// so inline in `currentColor` like OpenAI's.
export function XaiMark() {
  const { t } = useLingui();
  return (
    <svg viewBox="0 0 24 24" role="img" aria-label={t`xAI`} fill="currentColor" className={INK}>
      <path
        fillRule="evenodd"
        d="M6.469 8.776L16.512 23h-4.464L2.005 8.776H6.47zm-.004 7.9l2.233 3.164L6.467 23H2l4.465-6.324zM22 2.582V23h-3.659V7.764L22 2.582zM22 1l-9.952 14.095-2.233-3.163L17.533 1H22z"
      />
    </svg>
  );
}

// Ollama's mark from Simple Icons, inline for the same reason as OpenAI's: it
// is drawn in one colour, and `currentColor` keeps it legible on both themes.
export function OllamaMark() {
  const { t } = useLingui();
  return (
    <svg viewBox="0 0 24 24" role="img" aria-label={t`Ollama`} fill="currentColor" className={INK}>
      <path d="M16.361 10.26a.894.894 0 0 0-.558.47l-.072.148.001.207c0 .193.004.217.059.353.076.193.152.312.291.448.24.238.51.3.872.205a.86.86 0 0 0 .517-.436.752.752 0 0 0 .08-.498c-.064-.453-.33-.782-.724-.897a1.06 1.06 0 0 0-.466 0zm-9.203.005c-.305.096-.533.32-.65.639a1.187 1.187 0 0 0-.06.52c.057.309.31.59.598.667.362.095.632.033.872-.205.14-.136.215-.255.291-.448.055-.136.059-.16.059-.353l.001-.207-.072-.148a.894.894 0 0 0-.565-.472 1.02 1.02 0 0 0-.474.007Zm4.184 2c-.131.071-.223.25-.195.383.031.143.157.288.353.407.105.063.112.072.117.136.004.038-.01.146-.029.243-.02.094-.036.194-.036.222.002.074.07.195.143.253.064.052.076.054.255.059.164.005.198.001.264-.03.169-.082.212-.234.15-.525-.052-.243-.042-.28.087-.355.137-.08.281-.219.324-.314a.365.365 0 0 0-.175-.48.394.394 0 0 0-.181-.033c-.126 0-.207.03-.355.124l-.085.053-.053-.032c-.219-.13-.259-.145-.391-.143a.396.396 0 0 0-.193.032zm.39-2.195c-.373.036-.475.05-.654.086-.291.06-.68.195-.951.328-.94.46-1.589 1.226-1.787 2.114-.04.176-.045.234-.045.53 0 .294.005.357.043.524.264 1.16 1.332 2.017 2.714 2.173.3.033 1.596.033 1.896 0 1.11-.125 2.064-.727 2.493-1.571.114-.226.169-.372.22-.602.039-.167.044-.23.044-.523 0-.297-.005-.355-.045-.531-.288-1.29-1.539-2.304-3.072-2.497a6.873 6.873 0 0 0-.855-.031zm.645.937a3.283 3.283 0 0 1 1.44.514c.223.148.537.458.671.662.166.251.26.508.303.82.02.143.01.251-.043.482-.08.345-.332.705-.672.957a3.115 3.115 0 0 1-.689.348c-.382.122-.632.144-1.525.138-.582-.006-.686-.01-.853-.042-.57-.107-1.022-.334-1.35-.68-.264-.28-.385-.535-.45-.946-.03-.192.025-.509.137-.776.136-.326.488-.73.836-.963.403-.269.934-.46 1.422-.512.187-.02.586-.02.773-.002zm-5.503-11a1.653 1.653 0 0 0-.683.298C5.617.74 5.173 1.666 4.985 2.819c-.07.436-.119 1.04-.119 1.503 0 .544.064 1.24.155 1.721.02.107.031.202.023.208a8.12 8.12 0 0 1-.187.152 5.324 5.324 0 0 0-.949 1.02 5.49 5.49 0 0 0-.94 2.339 6.625 6.625 0 0 0-.023 1.357c.091.78.325 1.438.727 2.04l.13.195-.037.064c-.269.452-.498 1.105-.605 1.732-.084.496-.095.629-.095 1.294 0 .67.009.803.088 1.266.095.555.288 1.143.503 1.534.071.128.243.393.264.407.007.003-.014.067-.046.141a7.405 7.405 0 0 0-.548 1.873c-.062.417-.071.552-.071.991 0 .56.031.832.148 1.279L3.42 24h1.478l-.05-.091c-.297-.552-.325-1.575-.068-2.597.117-.472.25-.819.498-1.296l.148-.29v-.177c0-.165-.003-.184-.057-.293a.915.915 0 0 0-.194-.25 1.74 1.74 0 0 1-.385-.543c-.424-.92-.506-2.286-.208-3.451.124-.486.329-.918.544-1.154a.787.787 0 0 0 .223-.531c0-.195-.07-.355-.224-.522a3.136 3.136 0 0 1-.817-1.729c-.14-.96.114-2.005.69-2.834.563-.814 1.353-1.336 2.237-1.475.199-.033.57-.028.776.01.226.04.367.028.512-.041.179-.085.268-.19.374-.431.093-.215.165-.333.36-.576.234-.29.46-.489.822-.729.413-.27.884-.467 1.352-.561.17-.035.25-.04.569-.04.319 0 .398.005.569.04a4.07 4.07 0 0 1 1.914.997c.117.109.398.457.488.602.034.057.095.177.132.267.105.241.195.346.374.43.14.068.286.082.503.045.343-.058.607-.053.943.016 1.144.23 2.14 1.173 2.581 2.437.385 1.108.276 2.267-.296 3.153-.097.15-.193.27-.333.419-.301.322-.301.722-.001 1.053.493.539.801 1.866.708 3.036-.062.772-.26 1.463-.533 1.854a2.096 2.096 0 0 1-.224.258.916.916 0 0 0-.194.25c-.054.109-.057.128-.057.293v.178l.148.29c.248.476.38.823.498 1.295.253 1.008.231 2.01-.059 2.581a.845.845 0 0 0-.044.098c0 .006.329.009.732.009h.73l.02-.074.036-.134c.019-.076.057-.3.088-.516.029-.217.029-1.016 0-1.258-.11-.875-.295-1.57-.597-2.226-.032-.074-.053-.138-.046-.141.008-.005.057-.074.108-.152.376-.569.607-1.284.724-2.228.031-.26.031-1.378 0-1.628-.083-.645-.182-1.082-.348-1.525a6.083 6.083 0 0 0-.329-.7l-.038-.064.131-.194c.402-.604.636-1.262.727-2.04a6.625 6.625 0 0 0-.024-1.358 5.512 5.512 0 0 0-.939-2.339 5.325 5.325 0 0 0-.95-1.02 8.097 8.097 0 0 1-.186-.152.692.692 0 0 1 .023-.208c.208-1.087.201-2.443-.017-3.503-.19-.924-.535-1.658-.98-2.082-.354-.338-.716-.482-1.15-.455-.996.059-1.8 1.205-2.116 3.01a6.805 6.805 0 0 0-.097.726c0 .036-.007.066-.015.066a.96.96 0 0 1-.149-.078A4.857 4.857 0 0 0 12 3.03c-.832 0-1.687.243-2.456.698a.958.958 0 0 1-.148.078c-.008 0-.015-.03-.015-.066a6.71 6.71 0 0 0-.097-.725C8.997 1.392 8.337.319 7.46.048a2.096 2.096 0 0 0-.585-.041Zm.293 1.402c.248.197.523.759.682 1.388.03.113.06.244.069.292.007.047.026.152.041.233.067.365.098.76.102 1.24l.002.475-.12.175-.118.178h-.278c-.324 0-.646.041-.954.124l-.238.06c-.033.007-.038-.003-.057-.144a8.438 8.438 0 0 1 .016-2.323c.124-.788.413-1.501.696-1.711.067-.05.079-.049.157.013zm9.825-.012c.17.126.358.46.498.888.28.854.36 2.028.212 3.145-.019.14-.024.151-.057.144l-.238-.06a3.693 3.693 0 0 0-.954-.124h-.278l-.119-.178-.119-.175.002-.474c.004-.669.066-1.19.214-1.772.157-.623.434-1.185.68-1.382.078-.062.09-.063.159-.012z" />
    </svg>
  );
}

// An OpenAI-compatible endpoint is a kind of server, not a brand, so it is the
// one mark here that is a generic glyph. It is whichever server the reader
// points it at, and borrowing any one vendor's mark would name the wrong one.
export function EndpointMark() {
  const { i18n } = useLingui();
  return <Server aria-label={i18n._(CONNECTOR_NAMES.compatible)} role="img" strokeWidth={1.75} />;
}

// Cursor's mark from Simple Icons (sourced from cursor.com/brand). One colour,
// so inline in `currentColor` like OpenAI's.
export function CursorMark() {
  return (
    <svg viewBox="0 0 24 24" role="img" aria-label="Cursor" fill="currentColor" className={INK}>
      <path d="M11.503.131 1.891 5.678a.84.84 0 0 0-.42.726v11.188c0 .3.162.575.42.724l9.609 5.55a1 1 0 0 0 .998 0l9.61-5.55a.84.84 0 0 0 .42-.724V6.404a.84.84 0 0 0-.42-.726L12.497.131a1.01 1.01 0 0 0-.996 0M2.657 6.338h18.55c.263 0 .43.287.297.515L12.23 22.918c-.062.107-.229.064-.229-.06V12.335a.59.59 0 0 0-.295-.51l-9.11-5.257c-.109-.063-.064-.23.061-.23" />
    </svg>
  );
}

// OpenCode's mark, the two paths of `packages/identity/mark.svg` in its
// repository with the dark app-icon square left out. The owner draws the inner
// block a step dimmer than the frame; an opacity keeps that on both themes.
export function OpenCodeMark() {
  return (
    <svg viewBox="96 96 320 320" role="img" aria-label="OpenCode" fill="currentColor" className={INK}>
      <path d="M320 224V352H192V224H320Z" opacity="0.45" />
      <path fillRule="evenodd" clipRule="evenodd" d="M384 416H128V96H384V416ZM320 160H192V352H320V160Z" />
    </svg>
  );
}

/**
 * The coding agents that can add Duct as an MCP server, keyed like `AGENTS` in
 * `lib/mcpTokensApi.js`. Claude Code's is its own mark (code.claude.com, via
 * Simple Icons) and VS Code's is the stable icon from Microsoft's brand page,
 * unedited. Codex is OpenAI's product and carries OpenAI's mark.
 */
export const AGENT_LOGOS = {
  claude: <img src="/icons/claude-code.svg" alt="Claude Code" width="24" height="24" decoding="async" />,
  codex: <OpenAiMark />,
  cursor: <CursorMark />,
  vscode: <img src="/icons/vscode.svg" alt="VS Code" width="24" height="24" decoding="async" />,
  opencode: <OpenCodeMark />,
};

/** An agent's mark on a tile, or a generic agent glyph when the name it gave
 *  itself matches none of ours. Decorative: the name is always beside it. */
export function AgentLogoTile({ id, className }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-foreground [&_img]:size-6 [&_svg]:size-6",
        className,
      )}
    >
      {(id && AGENT_LOGOS[id]) || <Bot strokeWidth={1.75} />}
    </span>
  );
}

export const LOGOS = {
  google_ads: <Img src="/icons/google-ads.svg" alt={CONNECTOR_NAMES.google_ads} />,
  gsc: <Img src="/icons/google-search-console.svg" alt={CONNECTOR_NAMES.gsc} />,
  ga4: <Img src="/icons/google-analytics.svg" alt={CONNECTOR_NAMES.ga4} />,
  gtm: <Img src="/icons/google-tag-manager.svg" alt={CONNECTOR_NAMES.gtm} />,
  meta_ads: <Img src="/icons/meta-ads.svg" alt={CONNECTOR_NAMES.meta_ads} />,
  stripe: <Img src="/icons/stripe.svg" alt={CONNECTOR_NAMES.stripe} />,
  apple_ads: <Img src="/icons/apple-search-ads.svg" alt={CONNECTOR_NAMES.apple_ads} />,
  revenuecat: <Img src="/icons/revenuecat.svg" alt={CONNECTOR_NAMES.revenuecat} />,
  openai_ads: <OpenAiMark />,
  hubspot: <Img src="/icons/hubspot.svg" alt={CONNECTOR_NAMES.hubspot} />,
  mixpanel: <Img src="/icons/mixpanel.svg" alt={CONNECTOR_NAMES.mixpanel} />,
  clarity: <Img src="/icons/clarity.svg" alt={CONNECTOR_NAMES.clarity} />,
  growthbook: <Img src="/icons/growthbook.svg" alt={CONNECTOR_NAMES.growthbook} />,
  github: <GitHubMark />,
  rss: <Img src="/icons/rss.svg" alt={CONNECTOR_NAMES.rss} />,
  // Content Studio's vendors on the owner's key, each the app icon its own
  // site serves (zernio.com, post-bridge.com, apify.com), unedited.
  zernio: <Img src="/icons/zernio.svg" alt={CONNECTOR_NAMES.zernio} />,
  // A one-colour black mark in a file, so it cannot follow currentColor like
  // GitHub's; inverted on the dark theme, where black on the tile vanishes.
  post_bridge: <Img src="/icons/post-bridge.png" alt={CONNECTOR_NAMES.post_bridge} className="dark:invert" />,
  apify: <Img src="/icons/apify.svg" alt={CONNECTOR_NAMES.apify} />,

  // Model providers
  anthropic: <AnthropicMark />,
  openai: <OpenAiMark />,
  gemini: <Img src="/icons/gemini.svg" alt={CONNECTOR_NAMES.gemini} />,
  openrouter: <OpenRouterMark />,
  xai: <XaiMark />,
  ollama: <OllamaMark />,
  compatible: <EndpointMark />,
};
