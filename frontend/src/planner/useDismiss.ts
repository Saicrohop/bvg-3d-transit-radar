import { useEffect, useEffectEvent, type RefObject } from 'react'

/** What takes the focus itself when it is clicked. */
const CONTROLS = 'button, input, select, summary, a, label'
const isControl = (target: EventTarget | null) => target instanceof Element && target.closest(CONTROLS) !== null

/** Escape, a click on something that takes no focus, or the focus or a click going to something else. */
export type DismissedBy = 'escape' | 'ground' | 'elsewhere'

/**
 * Says when what a control has opened is to be closed: with Escape, wherever the focus is, with a
 * click outside, and once the focus has left it. A press outside that may take the focus first
 * waits for its click: closing before could move what is pressed, and the click would miss it.
 */
export function useDismiss({ open, rootRef, focusRef, groundKeeps = false, onDismiss }: {
  open: boolean
  /** The control with what it opens: a press in it is its own. */
  rootRef: RefObject<HTMLElement | null>
  /** Where the focus stays while it is in use. */
  focusRef: RefObject<HTMLElement | null>
  /**
   * The focus may go to nothing without closing it. For buttons: Safari takes the focus from them
   * when they are pressed, and closed they could not get it back from another window.
   */
  groundKeeps?: boolean
  onDismiss(by: DismissedBy): void
}) {
  const dismiss = useEffectEvent(onDismiss)

  useEffect(() => {
    if (!open) return
    /** A press outside whose click has not come. */
    let pressed = false
    /** The focus went away and it was not closed. */
    let left = false
    const within = (ref: RefObject<HTMLElement | null>, target: EventTarget | null) =>
      ref.current?.contains(target as Node | null) ?? false

    /** The press is over, or never was one: what waited for its click is done now. */
    const settle = () => {
      pressed = false
      if (left && !within(focusRef, document.activeElement)) dismiss('elsewhere')
    }
    const onPress = (event: PointerEvent) => {
      // Only the main button leads to a click.
      pressed = event.button === 0 && !within(rootRef, event.target)
    }
    const onClick = (event: MouseEvent) => {
      pressed = false
      if (within(rootRef, event.target)) left = false
      else dismiss(isControl(event.target) ? 'elsewhere' : 'ground')
    }
    // The browser scrolls or drags instead.
    const onCancel = () => {
      if (pressed) settle()
    }
    const onMenu = (event: MouseEvent) => {
      if (!within(rootRef, event.target)) settle()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault()
        dismiss('escape')
      } else settle()
    }
    const onFocusOut = (event: FocusEvent) => {
      if (!within(focusRef, event.target) || within(focusRef, event.relatedTarget)) return
      left = true
      if (!pressed && (!groundKeeps || isControl(event.relatedTarget))) dismiss('elsewhere')
    }

    // Capturing: a click may remove what was clicked before it gets here.
    document.addEventListener('pointerdown', onPress, true)
    document.addEventListener('click', onClick, true)
    document.addEventListener('pointercancel', onCancel, true)
    document.addEventListener('contextmenu', onMenu, true)
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('focusout', onFocusOut, true)
    return () => {
      document.removeEventListener('pointerdown', onPress, true)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('pointercancel', onCancel, true)
      document.removeEventListener('contextmenu', onMenu, true)
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('focusout', onFocusOut, true)
    }
  }, [open, rootRef, focusRef, groundKeeps])
}
