// Observe the real startup window without a runtime, debugger or a quit request from the test.
if (!process.env.WORKFORCE_TEST_DATA) throw new Error('Expected an isolated profile');
const { app } = require('electron');
app.once('browser-window-created', (_, window) => {
  window.once('show', async () => {
    const text = await window.webContents.executeJavaScript('document.body.innerText');
    console.log('Startup window:', text);
    if (process.argv.includes('--close-window')) window.close();
    else await window.webContents.executeJavaScript('document.querySelector("button").click()');
  });
});
require('../../../app/main.cjs');
