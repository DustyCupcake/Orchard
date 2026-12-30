"use client";

import { useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";

/**
 * Put inside a `<form action={serverAction}>` in a Modal: closes the dialog
 * once the action has finished. A native dialog stays open through a redirect
 * back to the same page, on top of the banner that says what happened. Not for
 * a form that shows its own errors: it would close over them.
 */
export default function CloseDialogWhenDone() {
  const { pending } = useFormStatus();
  const ref = useRef<HTMLSpanElement>(null);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending) ref.current?.closest("dialog")?.close();
    wasPending.current = pending;
  }, [pending]);

  return <span ref={ref} hidden />;
}
