/** How far from the bottom the thread may be scrolled and still count as "at the bottom". */
export const FOLLOW_THRESHOLD_PX = 48;

/** True when a scrolled box shows its bottom (within the threshold): only then do new words pull the view down. */
export function isNearBottom(box: { scrollHeight: number; scrollTop: number; clientHeight: number }, threshold = FOLLOW_THRESHOLD_PX): boolean {
  return box.scrollHeight - box.scrollTop - box.clientHeight <= threshold;
}
