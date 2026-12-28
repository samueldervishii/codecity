/** A district as seen on screen. x and y are the label's center, in pixels. */
export interface LabelCandidate {
  id: string;
  /** Top-level folder. Subfolders only show up from closer by. */
  main: boolean;
  x: number; y: number;
  /** Size of the label text box. */
  width: number; height: number;
  /** Size of the district on screen. */
  spanX: number; spanY: number;
}

export interface Box { left: number; top: number; right: number; bottom: number }

const GAP = 10;
const MAX_LABELS = 22;
/** Share of the screen height a subfolder must cover to be named. */
const SUBFOLDER_SPAN = 0.2;

/**
 * Chooses which district labels to show: larger districts first, none that
 * overlap. A district too small for its label waits until the camera is closer,
 * and one that fills the screen gives way to the folders inside it.
 */
export function chooseLabels(
  candidates: readonly LabelCandidate[], shown: ReadonlySet<string>, screen: { width: number; height: number },
  reserved: readonly Box[] = [],
): Set<string> {
  const ranked = candidates
    .filter((c) => {
      const slack = shown.has(c.id) ? 0.85 : 1; // hysteresis, so labels do not flicker at the threshold
      if (c.x < 0 || c.y < 0 || c.x > screen.width || c.y > screen.height) return false;
      if (c.spanX < c.width * 0.9 * slack || c.spanY < c.height * 1.6 * slack) return false;
      if (!c.main && Math.sqrt(c.spanX * c.spanY) < screen.height * SUBFOLDER_SPAN * slack) return false;
      return Math.min(c.spanX / screen.width, c.spanY / screen.height) * slack < 0.75;
    })
    .map((c) => ({ c, rank: Math.sqrt(c.spanX * c.spanY) * (shown.has(c.id) ? 1.2 : 1) * (c.main ? 2 : 1) }))
    .sort((a, b) => b.rank - a.rank || (a.c.id < b.c.id ? -1 : 1));

  const taken: Box[] = [...reserved];
  const chosen = new Set<string>();
  for (const { c } of ranked) {
    const box = {
      left: c.x - c.width / 2 - GAP, right: c.x + c.width / 2 + GAP, top: c.y - c.height / 2 - GAP / 2, bottom: c.y + c.height / 2 + GAP / 2,
    };
    if (taken.some((t) => box.left < t.right && box.right > t.left && box.top < t.bottom && box.bottom > t.top)) continue;
    taken.push(box);
    chosen.add(c.id);
    if (chosen.size === MAX_LABELS) break;
  }
  return chosen;
}
