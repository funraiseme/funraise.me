import { useCallback, useRef } from 'react'

// Move focus on a step change, never on initial render or a background refresh.
export function useStepFocus(step: boolean | number) {
  const previous = useRef(step)
  return useCallback(
    (target: HTMLElement | null) => {
      if (!target || previous.current === step) return
      previous.current = step
      if (document.activeElement === document.body) target.focus()
    },
    [step],
  )
}
