/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { AxisMapping, computeChromeScale, displayOf, findDisplay, fitTerminalFontSize, nextZoom } from '../../common/presentation.js';

suite('Presentation - geometry', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	test('bars are scaled and the flexible area takes the rest', () => {
		const axis = new AxisMapping(1000, 3000, 300, 900, 2);
		assert.deepStrictEqual([0, 100, 300, 600, 900, 950, 1000].map(v => axis.map(v)), [0, 200, 600, 1700, 2800, 2900, 3000]);
	});

	test('flexible area never becomes negative', () => {
		const axis = new AxisMapping(1000, 500, 400, 600, 2);
		assert.ok(axis.map(500) >= axis.map(400));
	});

	test('scale keeps space for editors', () => {
		const source = { width: 1000, height: 1000 };
		assert.strictEqual(computeChromeScale(source, { width: 2000, height: 2000 }, { width: 100, height: 100 }, 0), 2);
		assert.strictEqual(computeChromeScale(source, { width: 2000, height: 2000 }, { width: 100, height: 100 }, 1), 2.4);
		assert.strictEqual(computeChromeScale(source, { width: 1000, height: 1000 }, { width: 600, height: 100 }, 5), 1);
	});

	test('zoom steps', () => {
		assert.deepStrictEqual([nextZoom(100, 1), nextZoom(100, -1), nextZoom(105, 1), nextZoom(105, -1), nextZoom(300, 1), nextZoom(50, -1)], [110, 90, 110, 100, 300, 50]);
	});

	test('terminal font shrinks only when needed', () => {
		const cell = { width: 10, height: 20 };
		assert.strictEqual(fitTerminalFontSize(20, cell, { cols: 80, rows: 10 }, { width: 800, height: 200 }), 20);
		assert.strictEqual(fitTerminalFontSize(20, cell, { cols: 160, rows: 10 }, { width: 800, height: 200 }), 10);
		assert.strictEqual(fitTerminalFontSize(20, cell, { cols: 80, rows: 40 }, { width: 800, height: 200 }), 5);
	});
});

suite('Presentation - displays', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	const laptop = { id: 1, label: 'Laptop', bounds: { x: 0, y: 0, width: 1512, height: 982 } };
	const projector = { id: 2, label: 'Projector', bounds: { x: 1512, y: 0, width: 1920, height: 1080 } };

	test('finds a display that was connected again with another id', () => {
		assert.strictEqual(findDisplay([laptop, projector], projector), projector);
		assert.strictEqual(findDisplay([laptop, projector], { ...projector, id: 7 }), projector);
		assert.strictEqual(findDisplay([laptop], projector), undefined);
	});

	test('finds the display of a window', () => {
		assert.strictEqual(displayOf([laptop, projector], { x: 1400, y: 10, width: 800, height: 600 }), projector);
		assert.strictEqual(displayOf([laptop, projector], { x: 10, y: 10, width: 800, height: 600 }), laptop);
		assert.strictEqual(displayOf([laptop, projector], { x: -5000, y: 0, width: 10, height: 10 }), undefined);
	});
});
