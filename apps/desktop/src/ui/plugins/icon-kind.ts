// What the `icon` of a plugin is: a picture, the name of an app icon, or neither (then the default).
// Owns: that choice. Never: draws it (PluginIcon.tsx) or knows which names the app has.

export const DEFAULT_ICON = 'squares-four';

export function iconKind(icon: string | undefined): { picture: string } | { name: string } {
  if (icon?.startsWith('data:image/')) return { picture: icon };
  return { name: icon && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(icon) ? icon : DEFAULT_ICON };
}
