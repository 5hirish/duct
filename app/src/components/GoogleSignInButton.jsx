"use client";

import { useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

// Google's two sign-in button themes, with their own hexes: the brand rules
// fix the fill, the stroke and the ink of each. Dark is the default because
// the button used to stand alone on a dark panel. Light is for a card where
// it is the second action: Google's black would outweigh the page's one
// filled button. In the dark theme both read as Google's dark button.
export const TONE_DARK = "dark";
export const TONE_LIGHT = "light";
const DARK =
  "border-[#8e918f] bg-[#131314] text-[#e3e3e3] hover:border-[#a9aca8] hover:bg-[#1a1a1b] hover:text-[#e3e3e3] active:bg-[#1f1f20] focus-visible:bg-[#131314] dark:bg-[#131314] dark:hover:bg-[#1a1a1b] dark:focus-visible:bg-[#131314] disabled:border-[#8e918f] disabled:bg-[#131314] disabled:text-[#9aa0a6] disabled:opacity-70 disabled:dark:bg-[#131314]";
const LIGHT =
  "border-[#747775] bg-white text-[#1f1f1f] hover:bg-[#f2f2f2] hover:text-[#1f1f1f] active:bg-[#e8e8e8] focus-visible:bg-white disabled:border-[#747775] disabled:bg-white disabled:text-[#1f1f1f] disabled:opacity-60 dark:border-[#8e918f] dark:bg-[#131314] dark:text-[#e3e3e3] dark:hover:bg-[#1a1a1b] dark:hover:text-[#e3e3e3] dark:focus-visible:bg-[#131314] disabled:dark:bg-[#131314] disabled:dark:text-[#9aa0a6]";
const TONES = { [TONE_DARK]: DARK, [TONE_LIGHT]: LIGHT };

export default function GoogleSignInButton({
  onClick,
  disabled = false,
  isLoading = false,
  className,
  label,
  loadingLabel,
  tone = TONE_DARK,
}) {
  const { t } = useLingui();
  // Defaults resolved here, not in the parameter list: `t` needs the hook.
  label ??= t`Sign in with Google`;
  loadingLabel ??= t`Signing in...`;
  return (
    <Button
      type="button"
      variant="default"
      size="lg"
      className={cn(
        "h-12 w-full @max-2xs:min-h-12 justify-center gap-3 rounded-4xl border font-medium shadow-sm",
        TONES[tone] || TONES[TONE_DARK],
        className
      )}
      onClick={onClick}
      disabled={disabled}
    >
      <GoogleLogo />
      {isLoading ? loadingLabel : label}
    </Button>
  );
}
