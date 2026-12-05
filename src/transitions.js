// Transitions live on the head of the incoming clip. A transition is a pure
// function of (clip, time) so the preview, the thumbnails and the exporter all
// composite exactly the same frame.

export const TRANSITIONS = [
  { id: 'none', label: 'None' },
  { id: 'fade', label: 'Fade' },
  { id: 'slide', label: 'Slide' },
  { id: 'zoom', label: 'Zoom' },
  { id: 'wipe', label: 'Wipe' },
  { id: 'whip', label: 'Whip' },
]

export const DEFAULT_TRANSITION = 'none'
export const DEFAULT_TRANSITION_DURATION = 0.5

export function transitionDuration(clip) {
  const requested = Number(clip.transitionDuration)
  const seconds = Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_TRANSITION_DURATION
  return Math.max(0.08, Math.min(seconds, Math.max(0.08, clip.duration)))
}

/** Progress through the incoming transition: 1 means fully settled. */
export function transitionState(clip, time) {
  const type = clip.transition || DEFAULT_TRANSITION
  if (type === 'none') return { type: 'none', p: 1 }
  const dur = transitionDuration(clip)
  const p = Math.max(0, Math.min(1, (time - clip.start) / dur))
  return { type, p }
}

export function transitionLabel(id) {
  return (TRANSITIONS.find((t) => t.id === id) || TRANSITIONS[0]).label
}
