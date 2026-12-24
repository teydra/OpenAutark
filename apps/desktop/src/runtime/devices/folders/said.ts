// What a synced folder says when it rests, or when one of its files does (engine.ts, service.ts); shown as it is on the page
// and to the AI. What a place itself cannot take is said in source.ts WHY.
// Owns: these sentences. Never: anything else.

export const SAID = {
  noMark: 'This is no longer the folder that was linked: its mark (.autark-sync) is missing. Set the folder up again to link it anew; nothing is deleted.',
  other: 'Another synced folder was set up at this place later. End that one or set this folder up at another place; nothing is deleted.',
  sameFolder: 'Another device keeps this synced folder at this very place too, for example on a network drive. One of them is enough: end it on one, or set it up at another place; nothing is deleted.',
  unreadable: 'It cannot be read now.',
  busy: 'It is in use by another program.',
  away: 'No device that has this version can be reached now.',
  idle: 'This folder does not run there now.',
  internet: 'Over the internet, 64 MB of synced files go through per day. This one comes once the devices are in the same network.',
  lists: 'Over the internet, 64 MB of synced files go through per day, and today they are used up. What changed on this device since then comes tomorrow, or once the devices are in the same network.',
  broken: 'It changed while it was on its way.',
  anew: 'The file changed since this conflict was shown. Look at it again and decide then.',
  oneFile: 'One of the versions is a deletion, so there are no two files to keep. Keep one of the versions.',
  taken: 'A file with the second name is there already.',
} as const;
