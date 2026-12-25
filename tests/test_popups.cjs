/* When unlock popups show and when they stay quiet. Test dependency: jsdom.
 * - A game with no saved list yet: the first reading of its save is quiet (that was earned
 *   before), and the next unlock pops up.
 * - The share build has no popup switch, so a "popups off" left by a full build is ignored there.
 * - The share build has no capture panel, so capture left on by a full build is turned off.
 * - Restoring an older backup keeps what the save already earns, without popups.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require(process.env.SCA_TEST_MODULES
  ? path.join(process.env.SCA_TEST_MODULES, 'jsdom') : 'jsdom');
const root = path.resolve(__dirname, '..');
const shareScript = fs.readFileSync(path.join(root, '.millennium/Dist/index.js'), 'utf8');
assert.ok(shareScript.includes('const SHARE_BUILD = true;'), 'the committed bundle is the share build');
const fullScript = shareScript.replace('const SHARE_BUILD = true;', 'const SHARE_BUILD = false;');
const page = '<!doctype html><html><head></head><body><main><aside><section><h2>FRIENDS WHO PLAY</h2><div>Friends</div></section><section><h2>ADDITIONAL CONTENT</h2><div>Manual</div></section></aside></main></body></html>';
const APP = 7940;
const KEY = `sca:progress:${APP}:v1`;

function makeWindow(name) {
  const dom = new JSDOM(page, { url: 'https://steamloopback.host/index.html', runScripts: 'outside-only' });
  dom.window.name = name;
  return dom.window;
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// A Steam window with the plugin loaded; `state` is what the backend answers for the game.
async function start(script, { state, captures = [], captureListFails = false, setup = () => {} }) {
  const host = makeWindow('SharedJSContext');
  const main = makeWindow('SP Desktop_uid0');
  const calls = [];
  host.MainWindowBrowserManager = { m_lastLocation: { pathname: `/routes/library/app/${APP}` } };
  host.g_PopupManager = { GetPopups: () => [{ window: main }] };
  host.SteamUIStore = { RunningApps: [{ appid: APP }] };
  host.Millennium = { callServerMethod: async (_plugin, method, args) => {
    const request = JSON.parse(args.payload);
    calls.push([method, request]);
    if (method === 'GetCaptureList') {
      if (captureListFails) throw new Error('Automatic backend unavailable');
      return JSON.stringify({ schemaVersion: 1, captures });
    }
    if (method === 'SetCapture') return JSON.stringify({ schemaVersion: 1, appId: request.appId, status: 'manual', message: 'Manual', progress: {}, supportedIndices: [] });
    if (request.appId === APP) return JSON.stringify(state());
    return JSON.stringify({ schemaVersion: 1, appId: request.appId, status: 'no-save', message: 'No save', progress: {}, supportedIndices: [] });
  } };
  host.Audio = undefined;
  setup(host);
  host.eval(script);
  await tick(); await tick();
  const runtime = host.__SCA_RUNTIME__;
  runtime.refresh(); await tick(); await tick();
  return { host, main, runtime, calls };
}
const toast = main => main.document.querySelector('#sca-toast-host .sca-toast-name')?.textContent || null;
async function poll(runtime) {
  await wait(1450); runtime.refresh(); await tick(); await tick();
}

(async () => {
  // 1. Nothing saved for this game yet and nothing earned in the save: the next unlock pops up.
  {
    const progress = {};
    const state = () => ({ schemaVersion: 1, appId: APP, status: 'watching', message: 'Watching config.cfg', saveFound: true,
      saveFileName: 'config.cfg', supportedIndices: [0, 1, 2], progress: { ...progress } });
    const { main, runtime, host } = await start(shareScript, { state });
    assert.equal(host.localStorage.getItem(KEY), '{}', 'the first reading of the save is the starting point');
    assert.equal(toast(main), null);
    progress['2'] = '2026-12-25T10:00:00Z';
    await poll(runtime);
    assert.equal(toast(main), 'Dancing in the Dark', 'the first unlock after that pops up');
    runtime.dispose();
    console.log('PASS in a game with nothing saved yet, the first unlock after the save was read pops up');
  }

  // 1b. A save that is not read yet (still being written) sets no starting point.
  {
    const { runtime, host } = await start(shareScript, { state: () => ({ schemaVersion: 1, appId: APP, status: 'stabilizing',
      message: 'Waiting', saveFound: true, supportedIndices: [0], progress: {} }) });
    assert.equal(host.localStorage.getItem(KEY), null);
    runtime.dispose();
  }

  // 1c. A first install with a save that already has unlocks: those stay quiet.
  {
    const state = () => ({ schemaVersion: 1, appId: APP, status: 'watching', message: 'Watching', saveFound: true,
      supportedIndices: [0, 1], progress: { '0': '2026-12-01T00:00:00Z', '1': '2026-12-02T00:00:00Z' } });
    const { main, runtime, host } = await start(shareScript, { state });
    assert.deepEqual(Object.keys(JSON.parse(host.localStorage.getItem(KEY))).sort(), ['0', '1']);
    assert.equal(toast(main), null, 'unlocks earned before the plugin was installed do not pop up');
    runtime.dispose();
    console.log('PASS a save that is still being written sets no starting point; unlocks found on the first reading stay quiet');
  }

  // 1d. A saved list that cannot be read (damaged) is never replaced by the empty starting point.
  {
    const state = () => ({ schemaVersion: 1, appId: APP, status: 'watching', message: 'Watching', saveFound: true, supportedIndices: [0], progress: {} });
    const { runtime, host } = await start(shareScript, { state, setup: host => host.localStorage.setItem(KEY, '{"24":"2026-11-01T00:00:00Z"') });
    await poll(runtime);
    assert.equal(host.localStorage.getItem(KEY), '{"24":"2026-11-01T00:00:00Z"', 'the unreadable list is left alone');
    runtime.dispose();
    console.log('PASS a saved list that cannot be read is not written over');
  }

  // 2. "Popups off" stored by a full build: the share build (no switch) still shows popups,
  // the full build (with the switch) keeps them off.
  for (const [script, shows] of [[shareScript, true], [fullScript, false]]) {
    const progress = { '0': '2026-12-01T00:00:00Z' };
    const state = () => ({ schemaVersion: 1, appId: APP, status: 'watching', message: 'Watching', saveFound: true,
      supportedIndices: [0, 1, 2], progress: { ...progress } });
    const { main, runtime } = await start(script, { state, setup: host => {
      host.localStorage.setItem('sca:popups:v1', 'off');
      host.localStorage.setItem(KEY, JSON.stringify({ '0': '2026-12-01T00:00:00Z' }));
    } });
    progress['2'] = '2026-12-25T10:00:00Z';
    await poll(runtime);
    assert.equal(toast(main), shows ? 'Dancing in the Dark' : null);
    assert.equal(runtime.diagnostics().popups.enabled, shows);
    runtime.dispose();
  }
  console.log('PASS the share build ignores a "popups off" left by a full build; the full build keeps its switch');

  // 3. Capture left on by a full build: the share build turns it off; the full build keeps it.
  for (const [script, turnedOff] of [[shareScript, true], [fullScript, false]]) {
    const state = () => ({ schemaVersion: 1, appId: APP, status: 'watching', message: 'Watching', saveFound: true, supportedIndices: [0], progress: {} });
    const { runtime, calls } = await start(script, { state, captures: [6080] });
    await tick(); await tick();
    const offs = calls.filter(([method, request]) => method === 'SetCapture' && request.appId === 6080 && request.enabled === false);
    assert.equal(offs.length, turnedOff ? 1 : 0, JSON.stringify(calls.map(c => c[0])));
    runtime.dispose();
  }
  console.log('PASS the share build turns off capture left on by a full build; the full build leaves it on');

  // 3b. The backend was not ready for the capture list at start: the first poll that shows capture
  // on turns it off, once.
  {
    let capture = { enabled: true, events: 0 };
    const state = () => ({ schemaVersion: 1, appId: APP, status: 'watching', message: 'Watching', saveFound: true, supportedIndices: [0], progress: {}, capture });
    const { runtime, calls } = await start(shareScript, { state, captureListFails: true, setup: host => {
      const call = host.Millennium.callServerMethod;
      host.Millennium.callServerMethod = async (plugin, method, args) => {
        if (method === 'SetCapture') capture = undefined;
        return call(plugin, method, args);
      };
    } });
    await poll(runtime); await poll(runtime);
    const offs = calls.filter(([method, request]) => method === 'SetCapture' && request.appId === APP && request.enabled === false);
    assert.equal(offs.length, 1, JSON.stringify(calls.map(c => c[0])));
    runtime.dispose();
    console.log('PASS the share build also turns capture off from a later check when the backend was not ready at start');
  }

  // 4. Restoring an older backup: what the save earns stays unlocked, with no popup.
  {
    const progress = { '0': '2026-12-01T00:00:00Z', '1': '2026-12-02T00:00:00Z' };
    const state = () => ({ schemaVersion: 1, appId: APP, status: 'watching', message: 'Watching', saveFound: true,
      supportedIndices: [0, 1], progress: { ...progress } });
    const { main, runtime, host } = await start(fullScript, { state, setup: host => {
      host.localStorage.setItem(KEY, JSON.stringify({ ...progress, '24': '2026-11-01T00:00:00Z' }));
    } });
    const doc = main.document;
    doc.querySelector('.sca-view').click();
    [...doc.querySelectorAll('.sca-tab')].find(b => b.dataset.tab === 'settings').click();
    [...doc.querySelectorAll('.sca-backup-area button')].find(b => b.textContent === 'Restore').click();
    doc.querySelector('.sca-backup').value = JSON.stringify({ version: 1, appId: APP, progress: { '25': '2026-10-01T00:00:00Z' } });
    [...doc.querySelectorAll('.sca-backup-area button')].find(b => b.textContent === 'Replace progress').click();
    const saved = JSON.parse(host.localStorage.getItem(KEY));
    assert.deepEqual(Object.keys(saved).sort(), ['0', '1', '25'], 'the hand mark comes from the backup, automatic ones stay');
    assert.equal(saved['0'], '2026-12-01T00:00:00Z', 'with the date they already had');
    await poll(runtime);
    assert.equal(toast(main), null, 'no popup for achievements that were already unlocked');
    runtime.dispose();
    console.log('PASS restoring an older backup keeps what the save already earns, without popups');
  }
  console.log('All popup tests passed.');
})().catch(error => { console.error(error); process.exit(1); });
