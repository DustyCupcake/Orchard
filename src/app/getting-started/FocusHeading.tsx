"use client";

import { useEffect, useRef } from "react";

// Moves keyboard and screen-reader focus to a step's heading when the step
// loads, so someone moving through the walkthrough hears where they are
// instead of starting again from the top of the page
// (docs/plans/getting-started-plan.md §5).
export default function FocusHeading({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <h1 ref={ref} tabIndex={-1} className={`${className ?? ""} focus:outline-none`}>
      {children}
    </h1>
  );
}
