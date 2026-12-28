// The base for the Tasks page: the app open on Tasks, filmed. phone.page is the app's page over its debugging connection
// (../../emulator-page.mjs: eval, text, go, spot, find, tap, type); pc.call reaches the company's PC.

export default async function ({ phone, fact, shell, APP, sleep, film, sheet, until, size: [width, height] }) {
  await phone.open();
  await sleep(2500);
  await until(() => shell('dumpsys activity activities | grep ResumedActivity | head -1'), (front) => typeof front === 'string' && front.includes(APP), 'Autark in front', 30000);
  await phone.page.go('#/tasks');
  await until(() => phone.page.text(), (text) => typeof text === 'string' && text.includes('To-dos') && text.includes('Calendar'), 'the Tasks page to show something', 90_000);
  await sleep(4000);
  await phone.picture('tasks');
  fact(`tasks: the page is at ${await phone.page.eval('location.hash')} and reads: ${(await phone.page.text()).replace(/\s+/g, ' ').slice(0, 300)}`);
  const x = Math.round(width / 2);
  const clip = await film('tasks', async () => {
    await shell(`input swipe ${x} ${Math.round(height * 0.7)} ${x} ${Math.round(height * 0.35)} 400`);
    await sleep(1200);
    await shell(`input swipe ${x} ${Math.round(height * 0.35)} ${x} ${Math.round(height * 0.7)} 400`);
  });
  await sheet(clip, 'tasks');
}
