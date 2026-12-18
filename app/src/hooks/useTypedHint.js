"use client";

import { useEffect, useState } from "react";

const TYPE_MS = 45;
const ERASE_MS = 18;
const READ_MS = 2400;
const PAUSE_MS = 350;

/**
 * A field's placeholder that types a question, leaves it to be read, rubs it
 * out and types the next. Still on the first one while `paused` (there is
 * something in the field) and under reduced motion.
 */
export function useTypedHint(questions, paused = false) {
  const [at, setAt] = useState({ i: 0, n: questions[0].length, erasing: true });
  const question = questions[at.i % questions.length];
  const n = Math.min(at.n, question.length);

  useEffect(() => {
    if (paused || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    const whole = n === question.length;
    const wait = at.erasing ? (whole ? READ_MS : n === 0 ? PAUSE_MS : ERASE_MS) : TYPE_MS;
    const timer = setTimeout(() => {
      if (document.hidden) setAt((was) => ({ ...was }));
      else if (!at.erasing) setAt({ i: at.i, n: n + 1, erasing: n + 1 >= question.length });
      else if (n === 0) setAt({ i: (at.i + 1) % questions.length, n: 0, erasing: false });
      else setAt({ i: at.i, n: Math.max(0, n - 2), erasing: true });
    }, wait);
    return () => clearTimeout(timer);
  }, [at, n, question, questions.length, paused]);

  return question.slice(0, n);
}
