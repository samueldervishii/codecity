/** Height of a line of text on a floor, in pixels. */
export const NAME_HEIGHT = 14;
const LEAST_WIDTH = 34;

/**
 * What to write on a floor, given its size on screen: the full name, only the part after the
 * last dot, or that part cut short. null when nothing readable fits.
 */
export function fitName(name: string, width: number, height: number, measure: (text: string) => number): string | null {
  if (height < NAME_HEIGHT || width < LEAST_WIDTH) return null;
  if (measure(name) <= width) return name;
  const short = name.slice(name.lastIndexOf('.') + 1);
  if (measure(short) <= width) return short;
  // Average width of a character, then a correction for wide ones.
  let count = Math.floor((width / measure(short)) * short.length);
  while (count > 3 && measure(`${short.slice(0, count)}…`) > width) count--;
  return count > 3 ? `${short.slice(0, count).trimEnd()}…` : null;
}
