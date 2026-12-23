// The settings pages an AI can go to directly: Android's own names for them (an intent action each), with the words a person would look
// for. A phone is asked which of them it has (shortcuts.ts), so a page it lacks never shows up there.
// Owns: that list. Never: opens anything.

export interface SettingsPage {
  action: string;
  title: string;
  /** Other words for it, German ones among them. */
  words?: string[];
  /** The page is about one app and needs its package. */
  needs?: 'package';
  /** It opens alone, and with an app's package it goes to that app. */
  takes?: 'package';
  /** It asks for a permission that adb's shell has and an app does not: it opens only over ADB. */
  shell?: true;
  minSdk?: number;
  maker?: string;
  /** Opening it does something at once. */
  acts?: true;
}

export const SETTINGS_PAGES: readonly SettingsPage[] = [
  { action: 'android.settings.SETTINGS', title: 'Settings', words: ['Einstellungen'] },
  { action: 'android.settings.BLUETOOTH_SETTINGS', title: 'Bluetooth', words: ['headphones', 'pair', 'Kopfhörer', 'koppeln'] },
  { action: 'android.settings.WIFI_SETTINGS', title: 'Wi-Fi', words: ['wlan', 'wifi', 'network', 'Netzwerk'] },
  { action: 'android.settings.APPLICATION_DETAILS_SETTINGS', title: 'App info', words: ['battery', 'permissions', 'storage', 'uninstall', 'Akku', 'Berechtigungen', 'Speicher'], needs: 'package' },
  { action: 'android.settings.APP_NOTIFICATION_SETTINGS', title: 'App notifications', words: ['notification', 'Benachrichtigungen'], needs: 'package' },
];
