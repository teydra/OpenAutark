// How long something is kept. The privacy page prints these numbers and the daily cleaning deletes by them,
// so the page and the program cannot say two different things. Change a number here, nowhere else.
export const KEEP = {
  draftHours: 24, // a text that was begun and not published
  networkHashDays: 2, // the hash of a network address, for the limits; its salt changes every day
  placeMonths: 12, // the hash that tells for one text whether two voices came from the same network
  letterDays: 90, // private letters
  noticeMonths: 12, // reports of unlawful content, our decision, objections
  statisticsDays: 31, // Cloudflare's own statistics
  databaseBackupDays: 7, // D1 "Time Travel" on the free plan; 30 on the paid plan (developers.cloudflare.com/d1/reference/time-travel)
};
