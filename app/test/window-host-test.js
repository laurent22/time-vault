// Tests for the main-process window controls, run under Electron because they
// need a real BrowserWindow.
//
// Usage: electron test/window-host-test.js

'use strict';

const { app, BrowserWindow } = require('electron');
const assert = require('node:assert');

const windowHost = require('../src/window-host');

const results = [];
function check(name, fn) {
	try {
		fn();
		results.push({ name, ok: true });
	} catch (e) {
		results.push({ name, ok: false, msg: e.message });
	}
}

async function checkAsync(name, fn) {
	try {
		await fn();
		results.push({ name, ok: true });
	} catch (e) {
		results.push({ name, ok: false, msg: e.message });
	}
}

app.on('window-all-closed', () => {});

// Read back what main.js actually asks for, rather than hardcoding the value
// the test wants: requiring main.js would create the real window, so this
// greps the source. Deleting the setting therefore fails the test below
// instead of silently leaving it asserting against its own constant.
function mainWindowThrottling() {
	const src = require('node:fs').readFileSync(
		require('node:path').join(__dirname, '..', 'src', 'main.js'), 'utf8');
	const m = src.match(/^\s*backgroundThrottling:\s*(true|false)\s*,/m);
	return m ? m[1] === 'true' : true;
}

app.whenReady().then(async () => {
	const makeWindow = () => new BrowserWindow({
		show: false,
		frame: false,
		transparent: true,
		skipTaskbar: true,
		alwaysOnTop: false,
	});

	check('always on top is off until asked for', () => {
		const w = makeWindow();
		try {
			assert.strictEqual(w.isAlwaysOnTop(), false);
		} finally {
			w.destroy();
		}
	});

	check('always on top uses a level that clears other applications', () => {
		// The bug this covers: plain setAlwaysOnTop(true) uses the 'floating'
		// level on macOS, which keeps the window above its own app's windows
		// but below another application's active window — so the widget kept
		// vanishing behind whatever was in front, which reads as the feature
		// simply not working. isAlwaysOnTop() is true either way, so the flag
		// cannot be the assertion; the level has to be read back.
		const w = makeWindow();
		try {
			windowHost.setAlwaysOnTop(w, true);
			assert.strictEqual(w.isAlwaysOnTop(), true, 'the flag should be set');

			if (process.platform === 'darwin') {
				// There's no getter for the level, so this asserts the
				// observable consequence: screen-saver level windows are also
				// pinned across Spaces, which 'floating' alone does not do.
				assert.strictEqual(w.isVisibleOnAllWorkspaces(), true,
					'a floating-only window would not be pinned across Spaces');
			}
		} finally {
			w.destroy();
		}
	});

	check('turning it off clears both the level and the Spaces pinning', () => {
		const w = makeWindow();
		try {
			windowHost.setAlwaysOnTop(w, true);
			windowHost.setAlwaysOnTop(w, false);
			assert.strictEqual(w.isAlwaysOnTop(), false);

			// Spaces are a macOS concept. On X11 isVisibleOnAllWorkspaces()
			// reports true whatever was set, so asserting it there fails for
			// a reason that has nothing to do with the code under test.
			if (process.platform === 'darwin') {
				assert.strictEqual(w.isVisibleOnAllWorkspaces(), false,
					'the Spaces pinning must be undone too, or the window stays stuck');
			}
		} finally {
			w.destroy();
		}
	});

	check('it can be toggled repeatedly', () => {
		const w = makeWindow();
		try {
			for (let i = 0; i < 3; i++) {
				windowHost.setAlwaysOnTop(w, true);
				assert.strictEqual(w.isAlwaysOnTop(), true, `on, round ${i}`);
				windowHost.setAlwaysOnTop(w, false);
				assert.strictEqual(w.isAlwaysOnTop(), false, `off, round ${i}`);
			}
		} finally {
			w.destroy();
		}
	});

	check('the Joplin flow restores the level it dropped', () => {
		// Authorisation drops always-on-top so Joplin's prompt is reachable,
		// then puts it back. Restoring with a bare setAlwaysOnTop(true) would
		// silently downgrade the level and break the feature from then on.
		const w = makeWindow();
		try {
			windowHost.setAlwaysOnTop(w, true);
			const was = w.isAlwaysOnTop();

			windowHost.setAlwaysOnTop(w, false);
			assert.strictEqual(w.isAlwaysOnTop(), false, 'should be dropped while waiting');

			if (was) windowHost.setAlwaysOnTop(w, true);
			assert.strictEqual(w.isAlwaysOnTop(), true, 'should be restored afterwards');
			if (process.platform === 'darwin') {
				assert.strictEqual(w.isVisibleOnAllWorkspaces(), true,
					'the restored window should be at the same level as before');
			}
		} finally {
			w.destroy();
		}
	});

	check('a destroyed or missing window is ignored rather than throwing', () => {
		// The window can go away while a sync is still finishing.
		const w = makeWindow();
		w.destroy();
		windowHost.setAlwaysOnTop(w, true);
		windowHost.setAlwaysOnTop(null, true);
		windowHost.setAlwaysOnTop(undefined, false);
	});

	await checkAsync('a hidden window keeps animating, so the clock keeps running', async () => {
		// Every Konfabulator Timer is backed by requestAnimationFrame
		// (shim/system.js), including the one-second tick that recomputes the
		// elapsed time. Chromium stops rAF dead for a hidden window unless
		// backgroundThrottling is off — and then the displayed time froze, the
		// tray menu kept reading the stale value, and a "Stop timer" click left
		// the capsule animation suspended so the icon stayed on its running
		// artwork until the window was shown again.
		//
		// setInterval is *not* throttled here, which is why the tray poll kept
		// running and made this look like a tray bug rather than a clock one.
		// Shown first, then hidden. A window created with show:false and never
		// shown is not throttled at all — it draws its ~90 frames either way —
		// so building the window hidden made this test pass with the bug
		// reintroduced. Only a window that has been visible and then hidden
		// gets throttled, which is exactly the widget's situation.
		const w = new BrowserWindow({
			show: true,
			width: 300,
			height: 200,
			webPreferences: {
				nodeIntegration: true,
				contextIsolation: false,
				backgroundThrottling: mainWindowThrottling(),
			},
		});

		try {
			await w.loadURL('data:text/html,' + encodeURIComponent(
				'<script>window.ticks=0;'
				+ '(function f(){window.ticks++;requestAnimationFrame(f);})();</script>'));

			await new Promise((r) => setTimeout(r, 500));
			w.hide();

			const read = () => w.webContents.executeJavaScript('window.ticks');
			const before = await read();
			await new Promise((r) => setTimeout(r, 1500));
			const after = await read();

			// A real run manages ~90 frames in 1.5s; throttled it is exactly 0.
			// Ten is clear of both without being sensitive to a slow CI runner.
			assert.ok(after - before > 10,
				`a hidden window drew ${after - before} frames in 1.5s;`
				+ ' the widget clock stops when rAF does');
		} finally {
			w.destroy();
		}
	});

	let failed = 0;
	for (const r of results) {
		if (r.ok) {
			console.log(`  ok   ${r.name}`);
		} else {
			failed++;
			console.log(`  FAIL ${r.name}`);
			console.log(`         ${r.msg}`);
		}
	}
	console.log(`\n${results.length - failed}/${results.length} passed`);
	app.exit(failed === 0 ? 0 : 1);
});
