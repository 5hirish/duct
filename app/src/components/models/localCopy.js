// The sentences about a model on this computer that more than one screen
// says: the editor's card, the Your AI page and a job's page. One table, so a
// download that stopped reads the same wherever she meets it.

import { msg } from "@lingui/core/macro";
import { LocalCode } from "@/lib/localModels";

/** Why a download stopped, by the shell's code; any other reason is `failed`. */
export const DOWNLOAD_STOPPED = {
  [LocalCode.NO_SPACE]: msg`Not enough free space on this computer.`,
  [LocalCode.OFFLINE]: msg`The download stopped. Check your connection and try again.`,
  // Her connection is fine: said so, because "check your connection" would send her looking for a fault that is not hers.
  [LocalCode.UNAVAILABLE]: msg`The files can’t be fetched right now. Your connection is fine; try again later.`,
  [LocalCode.CHECKSUM]: msg`The download arrived damaged. Try again.`,
  [LocalCode.FAILED]: msg`The download didn’t finish. Try again.`,
};

/** Why a press was refused before anything started. */
export const SETUP_REFUSED = {
  [LocalCode.NO_SPACE]: msg`Not enough free space on this computer`,
  [LocalCode.OFFLINE]: msg`Couldn’t reach the download. Check your connection`,
  [LocalCode.UNAVAILABLE]: msg`The files can’t be fetched right now. Try again later`,
  [LocalCode.BUSY]: msg`It is in use. Try again when the transcript is done`,
  [LocalCode.FAILED]: msg`That didn’t work. Try again`,
};

/** The sentence for a code from either table, falling back to its last line. */
export function sentenceFor(table, code) {
  return table[code] || table[LocalCode.FAILED];
}
