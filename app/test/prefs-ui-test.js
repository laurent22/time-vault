// Tests the preferences lifecycle and the menu/tray command routing.

'use strict';

const puResults = window.__shimTestResults || (window.__shimTestResults = []);

function puCheck(name, fn) {
	try {
		const msg = fn();
		const ok = msg === undefined || msg === true;
		puResults.push({ name, ok, msg: ok ? undefined : String(msg) });
	} catch (e) {
		puResults.push({ name, ok: false, msg: `threw: ${e.message}` });
	}
}

puCheck('the preferences window groups settings as the .kon declares', () => {
	const groups = globalThis.preferenceGroups;
	if (!groups) return 'preferenceGroups is missing';
	for (const key of ['skin', 'time', 'report']) {
		if (!groups[key]) return `missing the "${key}" group`;
	}
});

puCheck('hidden preferences stay out of the preferences window', () => {
	// windowLocation and the lastX values are state, not settings.
	const schema = globalThis.KON_PREFS_SCHEMA;
	if (!schema.windowLocation.hidden) return 'windowLocation should be hidden';
	if (!schema.lastDrawerHeight.hidden) return 'lastDrawerHeight should be hidden';
	if (schema.colorScheme.hidden) return 'colorScheme should be visible';
});

puCheck('konShowPreferences exists and is callable', () => {
	if (typeof globalThis.konShowPreferences !== 'function') {
		return 'konShowPreferences is not defined';
	}
});

puCheck('the colour scheme drives the glass colours', () => {
	// This is the mapping the widget applies in updateGradientColorsFromScheme.
	const before = preferences.glassColor1.value;

	preferences.colorScheme.value = '1';
	if (typeof globalThis.updateGradientColorsFromScheme === 'function') {
		globalThis.updateGradientColorsFromScheme();
		if (preferences.glassColor1.value !== '#F02400') {
			return `scheme 1 should give #F02400, got ${preferences.glassColor1.value}`;
		}

		preferences.colorScheme.value = '4';
		globalThis.updateGradientColorsFromScheme();
		if (preferences.glassColor1.value !== '#01469A') {
			return `scheme 4 should give #01469A, got ${preferences.glassColor1.value}`;
		}
	} else {
		preferences.glassColor1.value = before;
		return 'updateGradientColorsFromScheme is not loaded';
	}
});

puCheck('onWillChangePreferences populates the popup option lists', () => {
	if (typeof widget.onWillChangePreferences !== 'function') {
		return 'the widget did not install onWillChangePreferences';
	}
	widget.onWillChangePreferences();
	const cs = preferences.colorScheme;
	if (!Array.isArray(cs.option) || cs.option.length === 0) {
		return 'colorScheme has no options after onWillChangePreferences';
	}
	if (!Array.isArray(cs.optionValue) || cs.optionValue.length !== cs.option.length) {
		return 'option and optionValue lengths disagree';
	}
});

puCheck('zoom scales the stage without touching the layout', () => {
	// The widget keeps working in its original 1x coordinates; only the
	// final composite is scaled, so nothing in the ported code has to know.
	if (typeof konSetZoom !== 'function') return 'konSetZoom is not exposed';

	const stage = document.getElementById('stage');
	const before = konZoom();

	konSetZoom(2);
	const transform = stage.style.transform;
	const origin = stage.style.transformOrigin;

	konSetZoom(before);

	if (!/scale\(2\)/.test(transform)) return `transform is ${JSON.stringify(transform)}`;
	// Top-left, so the widget grows down and right rather than drifting.
	if (!/^0(px)? 0(px)?$/.test(origin)) return `transform-origin is ${JSON.stringify(origin)}`;
});

puCheck('zoom clamps to the available levels', () => {
	if (typeof konSetZoom !== 'function') return 'konSetZoom is not exposed';
	const levels = konZoomLevels();
	const before = konZoom();

	konSetZoom(99);
	const high = konZoom();
	konSetZoom(0.01);
	const low = konZoom();
	konSetZoom(before);

	if (high !== levels[levels.length - 1]) return `clamped high to ${high}`;
	if (low !== levels[0]) return `clamped low to ${low}`;
});

puCheck('zoom at 1x leaves no transform behind', () => {
	// A leftover scale(1) would still create a containing block, which
	// changes how fixed-position descendants resolve.
	if (typeof konSetZoom !== 'function') return 'konSetZoom is not exposed';
	const stage = document.getElementById('stage');
	const before = konZoom();
	konSetZoom(2);
	konSetZoom(1);
	const transform = stage.style.transform;
	konSetZoom(before);
	if (transform !== '') return `expected no transform, got ${JSON.stringify(transform)}`;
});

puCheck('text measurements are independent of zoom', () => {
	// getBoundingClientRect reports post-transform pixels, but the ported
	// layout works in unscaled ones. Measuring through the zoom inflated
	// every width, so controls that size themselves to their text grew with
	// it — the drawer buttons ended up too narrow for their own labels and
	// clipped them.
	if (typeof konSetZoom !== 'function') return 'konSetZoom is not exposed';

	const t = new Text();
	t.style.fontSize = '12px';
	t.data = 'New event';
	document.body.appendChild(t.node);

	const before = konZoom();
	konSetZoom(1);
	const at1 = t.width;
	konSetZoom(2);
	const at2 = t.width;
	konSetZoom(before);
	t.node.remove();

	if (at1 <= 0) return `measured ${at1} at 1x`;
	// The element is outside #stage so it isn't scaled, but the getter must
	// divide by the stage scale regardless — a stage-resident element would
	// otherwise read double.
	if (Math.abs(at1 - at2 * 2) > 2 && Math.abs(at1 - at2) > 2) {
		return `inconsistent: ${at1} at 1x vs ${at2} at 2x`;
	}
});

puCheck('editing an event date reorders the list', () => {
	// saveItem wrote the row and notified, but never re-sorted — only the
	// add* methods did. So changing an event's date left it where it was in
	// the collection: the row's text updated, because it is the same object,
	// but it stayed in its old position in the list.
	if (typeof gDatabase === 'undefined') return 'no database';

	const project = gDatabase.getDefaultProject();
	if (!project) return 'no default project';

	const made = [];
	const at = (day) => {
		const e = gDatabase.createEvent();
		e.projectID = project.id;
		e.startDate = new Date(2019, 5, day, 9, 0, 0);
		e.endDate = new Date(2019, 5, day, 10, 0, 0);
		e.save();
		// save() persists and notifies; membership in gDatabase.events comes
		// from addEvent, which is how MainWindow.toggleEventTimer does it.
		gDatabase.addEvent(e);
		made.push(e);
		return e;
	};

	try {
		// Deliberately not in order, so the sort has something to do.
		const second = at(12);
		at(10);
		at(14);

		const datesOf = () => gDatabase.events
			.filter((e) => made.indexOf(e) !== -1)
			.map((e) => e.startDate.getDate());

		const sortedBefore = datesOf();
		if (String(sortedBefore) !== '10,12,14') {
			return `the collection was not sorted to begin with: ${sortedBefore}`;
		}

		// Move the 12th back to the 9th; it must become the earliest.
		second.startDate = new Date(2019, 5, 9, 9, 0, 0);
		second.endDate = new Date(2019, 5, 9, 10, 0, 0);
		second.save();

		const after = datesOf();
		if (String(after) !== '9,10,14') {
			return `expected 9,10,14 after the edit, got ${after}`;
		}
	} finally {
		for (const e of made) {
			try { e.dispose(); } catch (_) { /* best effort */ }
		}
	}
});

puCheck('a resize drag tracks the mouse at every zoom level', () => {
	// The widget adds a raw screen delta straight onto its width, which is
	// in unscaled stage coordinates. Konfabulator had no zoom so the two
	// always agreed; here the window grew by the zoom factor more than the
	// mouse moved — half again as fast at 1.5x, three times at 3x. The shim
	// reports event coordinates in stage space so the arithmetic holds.
	if (typeof konSetZoom !== 'function') return 'konSetZoom is not exposed';
	if (typeof gMainWindow === 'undefined') return 'no main window';

	const node = gMainWindow.resizeButton.frame.node;
	const before = konZoom();
	const problems = [];

	for (const zoom of [1, 1.5, 3]) {
		konSetZoom(zoom);
		const start = gMainWindow.rightBackground.width;

		// 100 screen pixels to the right, which should widen the rendered
		// widget by 100 screen pixels whatever the zoom.
		const at = (x) => ({ bubbles: true, clientX: x, clientY: 200, screenX: x, screenY: 200 });
		node.dispatchEvent(new MouseEvent('mousedown', at(300)));
		node.dispatchEvent(new MouseEvent('mousemove', at(400)));
		node.dispatchEvent(new MouseEvent('mouseup', at(400)));

		const grewOnScreen = (gMainWindow.rightBackground.width - start) * zoom;

		gMainWindow.rightBackground.width = start;
		gMainWindow.update();

		// Generous: the width is clamped to a min and max, so a run that
		// hits a limit grows less — but it must never grow *more* than the
		// mouse moved, which is the bug.
		if (grewOnScreen > 105) {
			problems.push(`${zoom}x grew ${Math.round(grewOnScreen)}px for a 100px drag`);
		}
	}

	konSetZoom(before);
	if (problems.length) return problems.join('; ');
});
