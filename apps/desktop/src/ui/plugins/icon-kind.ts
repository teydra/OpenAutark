// What the `icon` of a plugin is: a picture, the name of an app icon, or neither. Then the first letter of its title stands
// for it, so that two of them side by side in the bar are never the same sign.
// Owns: that choice. Never: draws it (PluginIcon.tsx) or knows which names the app has.

/** Where no title is at hand, or one without a letter. */
export const DEFAULT_ICON = 'squares-four';

export function iconKind(icon: string | undefined): { picture: string } | { name: string } | undefined {
  if (icon?.startsWith('data:image/')) return { picture: icon };
  return icon && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(icon) ? { name: icon } : undefined;
}

/** The first letter or digit of a title, as a capital. */
export const letterOf = (title: string | undefined): string | undefined => title?.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase().slice(0, 1);
