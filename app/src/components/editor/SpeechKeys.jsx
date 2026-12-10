"use client";

// "Transcribing needs a key from X, Y or Z": the one sentence a person with no
// key that can do it reads, wherever they meet it. The names come from the
// backend, which knows the providers that time every word and keep the "um"s.

import { Trans, useLingui } from "@lingui/react/macro";

export default function SpeechKeys({ works }) {
  const { i18n } = useLingui();
  const names = new Intl.ListFormat(i18n.locale, { type: "disjunction" }).format(works || []);
  if (!names) return <Trans>None of your keys can transcribe a recording yet.</Trans>;
  return <Trans>To find the words to cut, Duct needs a key from {names}. Claude and ChatGPT can’t time each word.</Trans>;
}
