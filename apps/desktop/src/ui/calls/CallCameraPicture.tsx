// The camera of a call: the camera card with the cameras to choose from, where a pick also reaches what is already shown.
// Owns: that pairing. Never: the card (camera/CameraPicture.tsx) or what a pick does (chat/call/call-view.ts).

import { CameraPicture } from '../camera/CameraPicture.tsx';
import { pickCamera } from '../chat/call/call-view.ts';

export function CallCameraPicture(props: Omit<Parameters<typeof CameraPicture>[0], 'choose'>) {
  return <CameraPicture {...props} choose={pickCamera} />;
}