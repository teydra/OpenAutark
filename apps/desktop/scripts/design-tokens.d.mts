export type PaletteMode = 'light' | 'dark';
export function palette(css: string, theme: PaletteMode): (role: string) => [number, number, number, number];
export function nativeTokens(css?: string): Record<PaletteMode, Record<string, string>>;
export function formattedTokens(): string;
