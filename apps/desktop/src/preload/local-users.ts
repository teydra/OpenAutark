// Owns: the one private IPC channel of the local picker. Never: a company bridge or a main-world API.
import { ipcRenderer } from 'electron';
import { LOCAL_USERS_CHANNEL } from '../shared/model/local-user-picker.ts';
import { mountLocalUsers } from './local-users-page.ts';

window.addEventListener('DOMContentLoaded', () => {
  mountLocalUsers((action) => ipcRenderer.invoke(LOCAL_USERS_CHANNEL, action));
}, { once: true });
