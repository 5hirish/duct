"use client";

// Invitation landing page. Lives outside the (app) route group on purpose: the
// recipient is usually signed out, so it must render without AuthGuard and show
// who invited them before asking them to sign in.
//
// One press, not four. "Continue with Google" here starts Google's sign-in
// straight away (`/?signin=now`), and the way back finishes the job: someone
// who pressed it has already said yes, so the invitation is accepted for them
// if they came back as the person it was sent to. What it looks like in each
// state is `components/onboarding/Invitation.jsx`.

import { use, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import LanguageMenu from "@/components/LanguageMenu";
import Invitation, { InviteState } from "@/components/onboarding/Invitation";
import { acceptInvitation, fetchInvitation } from "@/lib/membersApi";
import { hydrateProjectsFromBackend, setActiveProjectId } from "@/lib/projects";
import { isGuestToken } from "@/lib/guest";
import {
  POST_SIGNIN_REDIRECT_KEY,
  SIGN_IN_NOW_PARAM,
  SIGN_IN_NOW_VALUE,
  authToken,
  clearAuthToken,
  decodeJwtPayload,
} from "@/lib/authFetch";

// The wordmark is a name, not copy: the literal-string check lets "Duct"
// through by name and this is the same word set in the logo's lowercase.
const WORDMARK = "duct";
/** sessionStorage: the invitation this tab pressed Continue on, before leaving for Google. */
const JOINING_KEY = "duct_invite_joining";
// Long enough to see the halves meet and the water cross, once.
const JOINED_MS = 1500;

function signedInEmail() {
  if (typeof window === "undefined") return "";
  const payload = decodeJwtPayload(authToken());
  // A guest has a real session and no address: to an invitation, signed out.
  if (!payload?.exp || payload.exp * 1000 <= Date.now() || isGuestToken()) return "";
  return (payload.sub || "").toLowerCase();
}

function takeJoining(token) {
  try {
    const pressed = sessionStorage.getItem(JOINING_KEY) === token;
    sessionStorage.removeItem(JOINING_KEY);
    return pressed;
  } catch {
    return false;
  }
}

export default function InvitePage({ params }) {
  const { token } = use(params);
  const router = useRouter();
  const [invitation, setInvitation] = useState(null);
  const [state, setState] = useState(InviteState.LOADING);
  const [error, setError] = useState("");
  const [viewerEmail, setViewerEmail] = useState("");
  const leaving = useRef(0);

  const join = useCallback(async () => {
    setState(InviteState.JOINING);
    setError("");
    try {
      const result = await acceptInvitation(token);
      // Pull the newly shared project into the local cache and make it active,
      // so the app opens on the project they were invited to.
      await hydrateProjectsFromBackend();
      setActiveProjectId(result.project_id);
      window.dispatchEvent(new Event("duct:project-changed"));
      setState(InviteState.JOINED);
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      leaving.current = setTimeout(() => router.replace(`/project/${result.project_id}/members`), still ? 0 : JOINED_MS);
    } catch (err) {
      setError(err.message);
      setState(InviteState.READY);
    }
  }, [token, router]);

  // Once per link: React's dev double-run would accept it twice, and the
  // second answer is "already used".
  const opened = useRef("");
  useEffect(() => {
    if (opened.current === token) return;
    opened.current = token;
    const email = signedInEmail();
    setViewerEmail(email);
    fetchInvitation(token)
      .then((found) => {
        setInvitation(found);
        const pressed = takeJoining(token);
        if (!email) setState(InviteState.SIGNED_OUT);
        else if (email !== found.invited_email) setState(InviteState.WRONG_ACCOUNT);
        else if (pressed) join();
        else setState(InviteState.READY);
      })
      .catch((err) => {
        setError(err.message);
        setState(InviteState.GONE);
      });
  }, [token, join]);
  useEffect(() => () => clearTimeout(leaving.current), []);

  function goSignIn() {
    try {
      sessionStorage.setItem(POST_SIGNIN_REDIRECT_KEY, `/invite/${token}`);
      sessionStorage.setItem(JOINING_KEY, token);
    } catch {
      // Private mode with storage disabled — they'll land on the app home and
      // can reopen the emailed link.
    }
    router.push(`/?${SIGN_IN_NOW_PARAM}=${SIGN_IN_NOW_VALUE}`);
  }

  return (
    <div className="invite-page">
      <header className="front-header">
        <span className="logo">
          {WORDMARK}
          <span className="logo-mark" aria-hidden="true" />
        </span>
        <div className="flex-1" />
        <LanguageMenu compact />
      </header>
      <main id="main-content" className="flex flex-1 flex-col" tabIndex={-1}>
        <Invitation
          state={state}
          invitation={invitation}
          viewerEmail={viewerEmail}
          error={error}
          onJoin={state === InviteState.SIGNED_OUT ? goSignIn : join}
          onSwitchAccount={() => {
            clearAuthToken();
            goSignIn();
          }}
        />
      </main>
    </div>
  );
}
