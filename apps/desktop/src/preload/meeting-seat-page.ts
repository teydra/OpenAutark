// What runs in a seat's page before the service's own code when the seat sits in the PC's own Chrome or Edge
// (main/meeting-browser.ts): the same seat the meeting window's preload makes (meeting.ts), always with the call's camera.
// Owns: nothing of its own; built as app/meeting-seat-page.js. Never: reaches Autark from the page.

import { pictureMix } from '../shared/media/picture-mix.ts';
import { meetingPage } from './meeting-page.ts';

pictureMix();
meetingPage(true, true);
