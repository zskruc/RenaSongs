import type { HomeLayoutSection, HomeLayoutSectionKey } from './discoveryPreferences';
import { availableOnHome } from './homeEditor';

/** The sheet reports the final zero-based index among visible rows. Fill only
 * those slots so hidden and unavailable sections keep their saved positions. */
export function moveHomeSection(
  sections: HomeLayoutSection[],
  key: HomeLayoutSectionKey,
  to: number,
  offline: boolean,
): HomeLayoutSection[] {
  const movable = (item: HomeLayoutSection) => item.enabled && availableOnHome(item.key, offline);
  const visible = sections.filter(movable);
  const from = visible.findIndex((item) => item.key === key);
  if (from < 0 || !Number.isInteger(to)) return sections;
  const target = Math.max(0, Math.min(to, visible.length - 1));
  if (from === target) return sections;
  const [moved] = visible.splice(from, 1);
  visible.splice(target, 0, moved);
  let index = 0;
  return sections.map((item) => movable(item) ? visible[index++] : item);
}
