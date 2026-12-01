import { useCallback, useRef } from "react";

import { shakeElement } from "./impactCore";

/** A container that can shake: `<div ref={ref}>` + `shake(8)` (6 oscillations / 350 ms, decaying; no-op with reduced motion) */
export function useScreenShake<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T>(null);
  const shake = useCallback((amplitude = 8) => shakeElement(ref.current, amplitude), []);
  return { ref, shake };
}
