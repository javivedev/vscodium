#!/usr/bin/env node
// End-to-end test of Presentation Mode. See docs/presentation-mode/desarrollo.md
//
//   node test/presentation-mode/e2e.mjs [--app /path/to/VSCodium.app] [--keep] [--only text]
//
// On Linux and Windows --app is the path of the executable.
// Without --app the development build in vscode/ is used (npm run transpile-client).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const vscode = join(root, 'vscode');
const { _electron } = createRequire(join(vscode, 'package.json'))('playwright-core');

const args = process.argv.slice(2);
const option = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const only = option('--only');
const built = option('--app');

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function until(what, check, timeout = 5000) {
	const start = Date.now();
	let last;
	do {
		last = await check();
		if (last) {
			return Date.now() - start;
		}
		await sleep(15);
	} while (Date.now() - start < timeout);
	throw new Error(`${what} (after ${timeout} ms)`);
}

function assert(condition, message) {
	if (!condition) {
		throw new Error(message);
	}
}

function executable() {
	if (process.platform === 'darwin') {
		const app = built ? resolve(built) : join(vscode, '.build/electron', readdirSync(join(vscode, '.build/electron')).find(f => f.endsWith('.app')) ?? '');
		const folder = join(app, 'Contents/MacOS');
		return join(folder, readdirSync(folder)[0]);
	}
	if (built) {
		return resolve(built);
	}
	const { nameShort, applicationName } = JSON.parse(readFileSync(join(vscode, 'product.json'), 'utf8'));
	return join(vscode, '.build/electron', process.platform === 'win32' ? `${nameShort}.exe` : applicationName);
}

// #region Profile and workspace

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'pm-')));
const workspace = join(temp, 'ws');
const userData = join(temp, 'ud');
const settingsFile = join(userData, 'User/settings.json');
mkdirSync(workspace);
mkdirSync(join(userData, 'User'), { recursive: true });
const settings = {
	'workbench.colorTheme': 'Dark Modern',
	'workbench.startupEditor': 'none',
	'workbench.secondarySideBar.defaultVisibility': 'hidden',
	'security.workspace.trust.enabled': false,
	'telemetry.telemetryLevel': 'off',
	'update.mode': 'none',
	'editor.fontSize': 14,
	'terminal.integrated.fontSize': 13,
	// the same commands work on all systems
	'terminal.integrated.defaultProfile.windows': 'Git Bash',
	'editor.stickyScroll.enabled': false,
	'files.hotExit': 'off',
	'presentation.fullscreen': false,
};
writeFileSync(settingsFile, JSON.stringify(settings, undefined, '\t'));
writeFileSync(join(workspace, 'app.ts'), Array.from({ length: 80 }, (_, i) => `export function f${i + 1}(value: number): string {\n\treturn 'linea ${i + 1}' + value;\n}\n`).join('\n'));
writeFileSync(join(workspace, 'main.py'), 'import math\n\nprint("hola", math.pi)\n');
const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
writeFileSync(join(workspace, 'clase.ipynb'), JSON.stringify({
	cells: [
		{ cell_type: 'markdown', metadata: {}, source: ['# Titulo de la clase\n', '\n', 'Texto en **negrita**'] },
		{ cell_type: 'code', execution_count: 1, metadata: {}, source: ['total = 41 + 1\n', 'print(total)'], outputs: [{ output_type: 'stream', name: 'stdout', text: ['resultado 42\n'] }] },
		{ cell_type: 'code', execution_count: 2, metadata: {}, source: ['grafica()'], outputs: [{ output_type: 'display_data', metadata: {}, data: { 'image/png': image } }] },
	],
	metadata: { language_info: { name: 'python' } }, nbformat: 4, nbformat_minor: 5,
}));
writeFileSync(join(workspace, 'LEEME.md'), '# Vista previa\n\nUn parrafo.\n');
const git = (...a) => execFileSync('git', a, { cwd: workspace, encoding: 'utf8' });
git('init', '-q', '-b', 'main');
// the application commits too, and a clean computer has no identity
git('config', 'user.name', 'test');
git('config', 'user.email', 'test@example.com');
git('add', '.');
git('commit', '-qm', 'inicio');

// #endregion

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
if (!built) {
	Object.assign(env, { NODE_ENV: 'development', VSCODE_DEV: '1', VSCODE_CLI: '1' });
}
const app = await _electron.launch({
	executablePath: executable(),
	cwd: built ? undefined : vscode,
	env,
	args: [...(built ? [] : ['.']), workspace, `--user-data-dir=${userData}`, `--extensions-dir=${join(temp, 'ext')}`, '--disable-updates', '--skip-welcome', '--skip-release-notes', '--use-inmemory-secretstorage', '--no-cached-data'],
});
const main = await app.firstWindow();
main.setDefaultTimeout(8000);
const errors = [];
for (const type of ['pageerror', 'console']) {
	main.on(type, m => {
		// the name of the packaged application is in the paths of every stack
		const text = (type === 'console' ? (m.type() === 'error' ? m.text() : '') : m.stack ?? m.message ?? '').replace(/codium(-|\s|%20)presentation/gi, 'app');
		if (/presentation|studentMode/i.test(text) && !text.includes('LEAKED DISPOSABLE')) {
			errors.push(text);
		}
	});
}
// the first start after installing is slow
await main.waitForSelector('.monaco-workbench .part.statusbar', { timeout: 60000 });
await main.waitForSelector('.explorer-folders-view .monaco-list-row', { timeout: 60000 });

// a second display is simulated when there is only one
const simulatedDisplay = await app.evaluate(({ screen }) => {
	const [first, second] = screen.getAllDisplays();
	globalThis.__displays = [first, second ?? { ...first, id: 987654, label: 'Simulated' }];
	screen.getAllDisplays = () => globalThis.__displays;
	return !second;
});

// dialogs of the system are not in the page, and they block the window on Windows
await app.evaluate(({ dialog }) => {
	globalThis.__dialogs = [];
	dialog.showMessageBox = async (...a) => {
		const options = a.at(-1);
		globalThis.__dialogs.push(options.message);
		return { response: options.cancelId ?? 0, checkboxChecked: false };
	};
});

// #region Helpers

const aux = () => app.windows().find(w => w !== main && !w.isClosed());
const otherKeys = { 'Meta+ArrowUp': 'Control+Home', 'Meta+ArrowDown': 'Control+End' };
const key = k => main.keyboard.press(process.platform === 'darwin' ? k : otherKeys[k] ?? k.replace('Meta', 'Control'));
const type = (text, delay = 0) => main.keyboard.type(text, { delay });

async function command(name) {
	await main.keyboard.press('F1');
	await main.waitForSelector('.quick-input-widget:not([style*="display: none"]) input');
	await type(name);
	const label = name.split(': ').pop().toLowerCase();
	const find = () => main.evaluate(l => {
		const rows = [...document.querySelectorAll('.quick-input-list .monaco-list-row')];
		return { rows: rows.map(r => r.querySelector('.label-name')?.textContent.toLowerCase().split(': ').pop()).indexOf(l), focused: rows.findIndex(r => r.classList.contains('focused')) };
	}, label);
	await until(`command '${name}' is offered`, async () => (await find()).rows >= 0);
	for (let i = 0; i < 10; i++) {
		const { rows, focused } = await find();
		if (rows === focused) {
			break;
		}
		await main.keyboard.press(rows > focused ? 'ArrowDown' : 'ArrowUp');
	}
	await main.keyboard.press('Enter');
	await sleep(150);
}

async function open(file) {
	await key('Meta+p');
	await main.waitForSelector('.quick-input-widget:not([style*="display: none"]) input');
	await type(file);
	await until(`${file} is offered`, () => main.evaluate(n => document.querySelector('.quick-input-list .monaco-list-row.focused')?.textContent.includes(n), file));
	await main.keyboard.press('Enter');
	await main.waitForSelector(`.tab.active[data-resource-name="${file}"]`);
	await sleep(150);
}

const mirroredEditor = (page = aux()) => page.evaluate(() => [...document.querySelectorAll('.presentation-mirror:not(.terminal)')].filter(e => e.style.display !== 'none').map(e => [...e.querySelectorAll('.view-line')].sort((a, b) => a.offsetTop - b.offsetTop).map(l => l.textContent.replace(/\u00a0/g, ' ')).join('\n')).join('\n---\n'));
const mirroredTerminal = (page = aux()) => page.evaluate(() => [...document.querySelectorAll('.presentation-mirror.terminal')].filter(e => e.style.display !== 'none').map(e => [...e.querySelectorAll('.xterm-rows > div')].map(l => l.textContent.replace(/\u00a0/g, ' ').trimEnd()).join('\n')).join('\n---\n'));
const auxText = selector => aux().evaluate(s => [...document.querySelectorAll(`.presentation-root ${s}`)].filter(e => e.getBoundingClientRect().width).map(e => e.textContent.replace(/\u00a0/g, ' ')).join('|'), selector);
const fontSize = (page, selector) => page.evaluate(s => parseFloat(getComputedStyle(document.querySelector(s)).fontSize), selector);
const background = (page, selector) => page.evaluate(s => { const m = getComputedStyle(document.querySelector(s)).backgroundColor.match(/\d+/g).map(Number); return (m[0] + m[1] + m[2]) / 3; }, selector);

async function start() {
	if (!aux()) {
		await command('View: Start Presentation');
		await until('presentation window opens', () => !!aux());
		await aux().waitForSelector('.presentation-root .part.statusbar');
	}
}

// clicks a file, so that the keyboard is in the window again and not in a web view
async function focusExplorer() {
	if (!await main.locator('.explorer-folders-view').isVisible()) {
		await main.locator('.part.activitybar .codicon-explorer-view-icon').first().click();
	}
	await main.locator('.explorer-folders-view .monaco-list-row', { hasText: 'app.ts' }).click();
}

async function noDialog() {
	const dialog = await main.evaluate(() => document.querySelector('.monaco-dialog-box')?.textContent) ?? (await app.evaluate(() => globalThis.__dialogs)).join();
	assert(!dialog, `unexpected dialog: ${dialog}`);
}

async function focusPreview() {
	// hidden web views of other editors stay in the page
	const center = () => main.evaluate(() => {
		for (const frame of document.querySelectorAll('iframe.webview.ready')) {
			const { x, y, width, height } = frame.getBoundingClientRect();
			if (width && document.elementFromPoint(x + width / 2, y + height / 2) === frame) {
				return [x + width / 2, y + height / 2];
			}
		}
		return undefined;
	});
	await until('preview is ready', center, 15000);
	await sleep(1000);
	await main.mouse.click(...await center());
	await until('preview has the focus', () => main.evaluate(() => document.activeElement?.tagName === 'IFRAME'));
}

async function paletteOpens() {
	await main.keyboard.press('F1');
	const opened = await main.waitForSelector('.quick-input-widget:not([style*="display: none"]) input', { timeout: 3000 }).then(() => true, () => false);
	await main.keyboard.press('Escape');
	return opened;
}

async function focusState() {
	const inPage = page => page?.evaluate(() => `${document.activeElement?.tagName}.${document.activeElement?.className} hasFocus=${document.hasFocus()}`).catch(e => e.message);
	const native = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(w => `${w.id}:${w.isFocused()}`).join()).catch(e => e.message);
	return `teacher ${await inPage(main)}; presentation ${await inPage(aux())}; windows ${native}`;
}

async function freshEditor(file = 'app.ts') {
	await open(file);
	await key('Meta+ArrowUp');
	await key('Meta+Home');
}

// #endregion

const tests = [];
const test = (name, run) => tests.push({ name, run });

test('1. the teacher works in dark mode', async () => {
	await open('app.ts');
	assert(await main.evaluate(() => document.querySelector('.monaco-workbench').classList.contains('vs-dark')), 'main window is not dark');
	assert(await background(main, '.part.editor .monaco-editor .monaco-editor-background') < 80, 'editor is not dark');
});

// without a presentation, to compare with 10a
let keysWorkInPreview = true;
test('1b. keyboard in a web view without a presentation', async () => {
	await open('LEEME.md');
	await command('Markdown: Open Preview');
	await focusPreview();
	keysWorkInPreview = await paletteOpens();
	const state = keysWorkInPreview ? '' : `the keys do not arrive: ${await focusState()}`;
	await focusExplorer();
	await command('View: Close All Editors');
	await open('app.ts');
	return state;
});

test('2-4. a second native window opens in light mode', async () => {
	const before = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
	await start();
	const { count, own, other } = await app.evaluate(({ BrowserWindow, screen }) => {
		const all = BrowserWindow.getAllWindows();
		const byTitle = all.find(w => w.webContents.getURL().includes('workbench'));
		const second = all.find(w => w !== byTitle);
		return { count: all.length, own: screen.getDisplayMatching(byTitle.getBounds()).id, other: second && screen.getDisplayMatching(second.getBounds()).id };
	});
	assert(count === before + 1, `expected one more window, got ${count - before}`);
	if (!simulatedDisplay) {
		assert(own !== other, 'the presentation is on the display of the teacher');
	}
	assert(await background(aux(), '.presentation-mirror .monaco-editor-background') > 200, 'presentation editor is not light');
	assert(await background(aux(), '.presentation-root .part.sidebar') > 200, 'presentation side bar is not light');
	assert(await background(main, '.part.sidebar') < 80, 'the theme of the teacher changed');
	await noDialog();
	return simulatedDisplay ? 'the second display is simulated' : 'on its own display';
});

test('5. typing is visible without saving', async () => {
	await freshEditor();
	const times = [];
	for (const c of 'const enVivo = 1;') {
		await main.keyboard.type(c);
	}
	let expected = 'const enVivo = 1;';
	for (const c of 'abcdefghij') {
		expected += c;
		await main.keyboard.type(c);
		times.push(await until('character arrives', async () => (await mirroredEditor()).startsWith(expected), 3000));
	}
	const first = (await mirroredEditor()).split('\n')[0];
	assert(first.startsWith('const enVivo = 1;abcdefghij'), `unexpected line: ${first}`);
	assert(!readFileSync(join(workspace, 'app.ts'), 'utf8').includes('enVivo'), 'file was saved');
	return `slowest character ${Math.max(...times)} ms, measured from outside`;
});

test('5b. deleting, undo and redo', async () => {
	for (let i = 0; i < 10; i++) { await main.keyboard.press('Backspace'); }
	await until('deleted', async () => /^const enVivo = 1;\s*export/.test(await mirroredEditor()));
	await key('Meta+z');
	await until('undone', async () => (await mirroredEditor()).startsWith('const enVivo = 1;abcdefghij'));
	await key('Meta+Shift+z');
	await until('redone', async () => /^const enVivo = 1;\s*export/.test(await mirroredEditor()));
});

test('5c. cursor and selection', async () => {
	await key('Meta+ArrowUp');
	await main.keyboard.press('Shift+ArrowDown');
	await until('selection is painted', () => aux().evaluate(() => !!document.querySelector('.presentation-mirror .selected-text')));
	assert(await aux().evaluate(() => !!document.querySelector('.presentation-mirror .presentation-cursor.highlighted')), 'no highlighted cursor');
	await main.keyboard.press('ArrowUp');
	await until('selection is removed', () => aux().evaluate(() => !document.querySelector('.presentation-mirror .selected-text')));
});

test('5d. scrolling and folding', async () => {
	await key('Meta+ArrowDown');
	await until('end of the file is visible', async () => (await mirroredEditor()).includes('linea 80'));
	await key('Meta+ArrowUp');
	await until('start of the file is visible', async () => (await mirroredEditor()).startsWith('const enVivo'));
	await command('Fold All');
	await until('regions are folded', async () => { const t = await mirroredEditor(); return !t.includes('linea 1') && t.includes('function f2'); });
	await command('Unfold All');
	await until('regions are unfolded', async () => (await mirroredEditor()).includes('linea 1'));
});

test('5e. find widget', async () => {
	await key('Meta+f');
	await sleep(200);
	await type('linea 1');
	await until('find widget is shown', () => aux().evaluate(() => [...document.querySelectorAll('.presentation-overlay-widget .find-widget textarea, .presentation-overlay-widget .find-widget input')].some(e => e.value === 'linea 1')));
	await until('matches are highlighted', () => aux().evaluate(() => !!document.querySelector('.presentation-mirror .findMatch, .presentation-mirror .currentFindMatch')));
	await main.keyboard.press('Escape');
});

test('5f. syntax highlighting uses the light theme', async () => {
	const color = page => page.evaluate(() => { const span = [...document.querySelectorAll('.view-line span span')].find(s => s.textContent === 'export' || s.textContent === 'const'); return span && getComputedStyle(span).color; });
	const [dark, light] = [await color(main), await color(aux())];
	assert(dark && light && dark !== light, `same colors: ${dark} ${light}`);
});

test('6. changing files, tabs and splitting', async () => {
	await open('main.py');
	await until('other file is shown', async () => (await mirroredEditor()).includes('import math'));
	assert(/app\.ts.*main\.py/.test((await auxText('.tabs-container')).replace(/\|/g, ' ')), 'tabs are missing');
	await command('View: Split Editor Right');
	await until('split is shown', async () => (await mirroredEditor()).split('\n---\n').length === 2);
	await key('Meta+w');
	await until('split is closed', async () => (await mirroredEditor()).split('\n---\n').length === 1);
});

test('7-9. the terminal is the same and commands run once', async () => {
	await command('Terminal: Create New Terminal');
	await until('terminal is shown', async () => (await mirroredTerminal()).trim().length > 0, 15000);
	await sleep(1200);
	await type('echo una-vez >> cuenta.txt; echo lis', 20);
	await until('typed command is visible', async () => /echo\s+lis/.test((await mirroredTerminal()).replace(/\n/g, '')));
	await type('to-$((40+2))\n');
	await until('output is visible', async () => (await mirroredTerminal()).includes('listo-42'));
	const runs = readFileSync(join(workspace, 'cuenta.txt'), 'utf8').trim().split('\n').length;
	assert(runs === 1, `command ran ${runs} times`);
	const size = await fontSize(aux(), '.presentation-mirror.terminal .xterm-rows');
	assert(size === 22, `terminal font size is ${size}`);
});

test('8b. colors, interactive programs and history', async () => {
	await type('printf "\\033[31mrojo\\033[0m\\n"\n');
	await until('colored output', () => aux().evaluate(() => [...document.querySelectorAll('.presentation-mirror.terminal .xterm-rows span')].some(s => s.textContent.trim() === 'rojo' && /xterm-fg-1/.test(s.className))));
	await type('seq 1 200 | less\n');
	await until('less is open', async () => /^1$/m.test(await mirroredTerminal()));
	await type(' ');
	await until('less moved', async () => !/^1$/m.test(await mirroredTerminal()));
	await type('q');
	await until('less is closed', async () => (await mirroredTerminal()).includes('rojo'));
	await main.keyboard.press('ArrowUp');
	// a long prompt wraps the command
	await until('history is visible', async () => (await mirroredTerminal()).replace(/\s/g, '').endsWith('seq1200|less'));
	await main.keyboard.press('Control+c');
});

test('8c. several terminals', async () => {
	await command('Terminal: Split Terminal');
	await until('two terminals', async () => (await mirroredTerminal()).split('\n---\n').length === 2, 10000);
	await command('Terminal: Kill the Active Terminal Instance');
	await until('one terminal', async () => (await mirroredTerminal()).split('\n---\n').length === 1);
});

test('10. source control', async () => {
	await open('app.ts');
	await key('Meta+s');
	await main.keyboard.press('Control+Shift+G');
	await until('changed file is listed', async () => (await auxText('.part.sidebar .monaco-list-row')).includes('app.ts'), 15000);
	await main.locator('.part.sidebar .scm-editor .monaco-editor').first().click();
	await type('mensaje de prueba');
	await until('commit message is visible', async () => (await auxText('.part.sidebar .scm-editor')).includes('mensaje de prueba'));
	await command('Git: Commit All');
	await until('commit exists', () => git('log', '--format=%s').includes('mensaje de prueba'), 15000).catch(() => { throw new Error('commit was not created: ' + git('log', '--oneline')); });
	assert(git('log', '--format=%s').trim().split('\n').length === 2, 'more than one commit');
	await command('View: Show Explorer');
});

const webviewText = () => aux().evaluate(() => [...document.querySelectorAll('.presentation-root iframe')].filter(f => f.getBoundingClientRect().width).map(f => {
	const text = n => n.nodeType === 3 ? n.data : /^(STYLE|SCRIPT)$/.test(n.nodeName) ? '' : [...(n.shadowRoot?.childNodes ?? []), ...n.childNodes].map(text).join('');
	return f.contentDocument?.body ? text(f.contentDocument.body) : '';
}).join('\n---\n'));

test('10a. notebooks and web views', async () => {
	await open('clase.ipynb');
	await until('markdown and results are visible', async () => { const text = await webviewText(); return text.includes('Titulo de la clase') && text.includes('resultado 42'); }, 20000);
	await until('images are visible', () => aux().evaluate(() => [...document.querySelectorAll('.presentation-root iframe')].some(f => [...f.contentDocument.querySelectorAll('img')].some(i => i.naturalWidth === 1))));
	const color = await aux().evaluate(() => { const d = [...document.querySelectorAll('.presentation-root iframe')].map(f => f.contentDocument).find(d => d.querySelector('.preview')); return getComputedStyle(d.querySelector('.preview')).color; });
	assert(Number(/\d+/.exec(color)[0]) < 120, `text of a notebook is not dark: ${color}`);
	assert(await aux().evaluate(() => [...document.querySelectorAll('.presentation-root iframe')].every(f => !f.contentDocument.querySelector('script'))), 'scripts were copied');

	await main.locator('.notebookOverlay .cell.code .monaco-editor .view-line').first().click();
	await key('Meta+ArrowDown');
	await type('  # nota');
	await until('typing in a cell is visible', async () => (await mirroredEditor()).includes('print(total)  # nota'));

	// every editor fills the place that the notebook reserves for it
	const misplaced = await aux().evaluate(() => [...document.querySelectorAll('.presentation-root .notebookOverlay .presentation-placeholder')].filter(p => p.firstElementChild).filter(p => {
		const [a, b, cell] = [p.getBoundingClientRect(), p.firstElementChild.getBoundingClientRect(), p.closest('.monaco-list-row').getBoundingClientRect()];
		return Math.abs(a.top - b.top) > 2 || Math.abs(a.height - b.height) > 2 || b.top < cell.top || b.bottom > cell.bottom + 2;
	}).length);
	assert(misplaced === 0, `${misplaced} cells are misplaced`);
	await command('File: Revert File');

	await open('LEEME.md');
	await command('Markdown: Open Preview');
	await until('preview is visible', async () => (await webviewText()).includes('Un parrafo.'), 15000);
	if (keysWorkInPreview) {
		await focusPreview();
		assert(await paletteOpens(), 'the presentation takes the keyboard of a web view');
	} else {
		await focusExplorer();
	}
	await command('View: Close All Editors');
	await open('app.ts');
});

test('10b. command palette and context menu', async () => {
	await main.keyboard.press('F1');
	await type('presentation');
	await until('palette is visible', async () => (await auxText('.quick-input-widget .monaco-list-row')).includes('Pause Presentation'));
	await main.keyboard.press('Escape');
	await until('palette is closed', async () => !(await auxText('.quick-input-widget')));
	await main.locator('.explorer-folders-view .monaco-list-row').last().click({ button: 'right' });
	await until('context menu is visible', () => aux().evaluate(() => { const search = n => [...(n.shadowRoot ?? n).querySelectorAll('*')].some(e => (e.classList.contains('monaco-menu') && e.textContent.includes('Rename')) || (e.shadowRoot && search(e))); return search(document.querySelector('.presentation-root')); }));
	await main.keyboard.press('Escape');
});

test('11. zoom of the presentation is independent', async () => {
	await open('app.ts');
	const mainState = async () => [await main.evaluate(() => Math.round(devicePixelRatio * 100)), await fontSize(main, '.part.editor .view-lines')].join();
	const auxState = async () => [await aux().evaluate(() => `${Math.round(devicePixelRatio * 100)},${Math.round(document.querySelector('.presentation-root .part.statusbar').getBoundingClientRect().height)}`), await fontSize(aux(), '.presentation-mirror .view-lines')].join();
	const [teacher, audience] = [await mainState(), await auxState()];
	assert(await fontSize(main, '.part.editor .view-lines') === 14 && await fontSize(aux(), '.presentation-mirror .view-lines') === 24, 'unexpected sizes');

	await key('Meta+NumpadAdd');
	await until('zoom of the teacher changed', async () => await mainState() !== teacher);
	await sleep(400);
	assert(await auxState() === audience, 'zoom of the teacher changed the presentation');
	await key('Meta+NumpadSubtract');
	await until('zoom of the teacher is back', async () => await mainState() === teacher);

	await main.locator('[id="status.presentation.zoomIn"]').click();
	await until('presentation grew', async () => await fontSize(aux(), '.presentation-mirror .view-lines') === 26);
	await main.locator('[id="status.presentation.zoomIn"]').click();
	await until('presentation grew again', async () => await fontSize(aux(), '.presentation-mirror .view-lines') === 30);
	assert(await mainState() === teacher, 'zoom of the presentation changed the window of the teacher');
	await main.locator('[id="status.presentation.zoomOut"]').click();
	await until('presentation shrank', async () => await fontSize(aux(), '.presentation-mirror .view-lines') === 26);
	await main.locator('[id="status.presentation.zoomReset"]').click();
	await until('presentation is back', async () => await auxState() === audience);
	await command('View: Focus Active Editor Group');
	const saved = JSON.parse(readFileSync(settingsFile, 'utf8'));
	assert(saved['editor.fontSize'] === 14 && saved['workbench.colorTheme'] === 'Dark Modern', 'settings of the teacher changed');
	assert(!('window.menuStyle' in saved) && !('window.dialogStyle' in saved), 'temporary settings were saved');
});

test('12. pause and resume', async () => {
	await freshEditor();
	const before = await aux().evaluate(() => document.querySelector('.presentation-root').textContent.length);
	await command('View: Pause Presentation');
	await freshEditor();
	await type('SECRETO');
	await sleep(600);
	assert(!(await aux().evaluate(() => document.body.textContent)).includes('SECRETO'), 'change is visible while paused');
	assert(await aux().evaluate(() => document.querySelector('.presentation-root').textContent.length) > before / 2, 'last view is gone');
	await command('View: Resume Presentation');
	await until('change is visible after resuming', async () => (await mirroredEditor()).startsWith('SECRETO'));
	await key('Meta+z');
});

test('12b. read only', async () => {
	const content = () => main.evaluate(() => document.querySelector('.part.editor .view-lines').textContent.replace(/\u00a0/g, ' '));
	// the undo of the previous scenario may still be on its way
	await until('last change is undone', async () => (await content()).startsWith('const enVivo'));
	const before = await content();
	await aux().mouse.click(700, 300);
	await aux().keyboard.type('XYZ');
	await sleep(300);
	const after = await content();
	assert(after === before, `the audience can edit: ${after.slice(0, 60)}`);
});

test('13. display is disconnected and connected again', async () => {
	await app.evaluate(({ screen, BrowserWindow }) => {
		const all = globalThis.__displays;
		const main = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('workbench'));
		const own = screen.getDisplayMatching(main.getBounds());
		screen.getAllDisplays = () => all.filter(d => d.id === own.id);
		screen.emit('display-removed', {}, all.find(d => d.id !== own.id));
	});
	await until('window closes', () => !aux());
	await freshEditor();
	await type('SIGUE');
	await until('the teacher can continue', async () => (await main.evaluate(() => document.querySelector('.part.editor .view-lines').textContent)).includes('SIGUE'));
	assert((await main.evaluate(() => document.querySelector('.part.statusbar').textContent)).includes('No display'), 'no indicator');
	await app.evaluate(({ screen }) => { screen.getAllDisplays = () => globalThis.__displays; screen.emit('display-added', {}, globalThis.__displays[1]); });
	await until('presentation is back', () => !!aux());
	await aux().waitForSelector('.presentation-mirror');
	await until('content is back', async () => (await mirroredEditor()).startsWith('SIGUE'));
	await key('Meta+z');
	return 'simulated';
});

test('stop closes only the presentation', async () => {
	await command('View: Stop Presentation');
	await until('window closes', () => !aux());
	assert(!(await main.evaluate(() => document.querySelector('.part.statusbar').textContent)).includes('Presenting'), 'indicator is still visible');
	await sleep(500);
	await noDialog();
	await freshEditor();
	await type('fin');
	await until('the teacher can continue', async () => (await main.evaluate(() => document.querySelector('.part.editor .view-lines').textContent)).startsWith('fin'));
});

test('button in the status bar', async () => {
	const opened = [];
	const onWindow = w => opened.push(w);
	app.on('window', onWindow);
	await main.locator('[id="status.presentation"]').dblclick();
	await until('presentation starts with the button', () => !!aux(), 10000);
	await aux().waitForSelector('.presentation-root .part.statusbar');
	await until('state is visible', () => main.evaluate(() => document.querySelector('.part.statusbar').textContent.includes('Presenting')));
	await sleep(1000);
	app.off('window', onWindow);
	assert(opened.length === 1 && aux(), `a double click opened ${opened.length} windows`);
	await main.locator('[id="status.presentation.stop"]').click();
	await until('presentation stops', () => !aux());
	await command('View: Focus Active Editor Group');
});

test('student mode turns off automatic suggestions', async () => {
	const suggests = async () => {
		await main.keyboard.press('Escape');
		await key('Meta+ArrowDown');
		await type('\nf1');
		await sleep(1500);
		return main.evaluate(() => !!document.querySelector('.suggest-widget.visible'));
	};
	assert(await suggests(), 'suggestions are expected without student mode');
	await command('Preferences: Toggle Student Mode');
	await main.waitForSelector('.part.statusbar :text("Student Mode")');
	assert(!await suggests(), 'suggestions are still automatic');
	writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(readFileSync(settingsFile, 'utf8')), 'editor.quickSuggestions': { other: 'on' }, '[typescript]': { 'editor.quickSuggestions': { other: 'on' } } }));
	await sleep(1000);
	assert(!await suggests(), 'settings.json overrides student mode');
	await main.keyboard.press('Control+Space');
	await main.waitForSelector('.suggest-widget.visible');
	await main.keyboard.press('Escape');
});

let failed = 0;
for (const { name, run } of tests) {
	if (only && !name.includes(only)) {
		continue;
	}
	const begin = Date.now();
	try {
		const note = await run();
		console.log(`ok    ${name}${note ? ` (${note})` : ''} [${Date.now() - begin} ms]`);
	} catch (error) {
		failed++;
		console.log(`FAIL  ${name}: ${error.message.split('\n')[0]}`);
		console.log(`      focus: ${await focusState()}`);
		const folder = process.env.PM_SCREENSHOTS;
		if (folder) {
			mkdirSync(folder, { recursive: true });
			const file = name.replace(/[^\w]+/g, '-');
			await main.screenshot({ path: join(folder, `${file}-main.png`) }).catch(() => { });
			await aux()?.screenshot({ path: join(folder, `${file}-aux.png`) }).catch(() => { });
		}
		// one failure must not break the scenarios that follow
		await main.keyboard.press('Escape');
		await focusExplorer().catch(() => { });
	}
}
if (errors.length) {
	failed++;
	console.log(`FAIL  errors were logged:\n${[...new Set(errors)].join('\n').slice(0, 4000)}`);
}
const exited = new Promise(r => app.process().once('exit', r));
await app.evaluate(({ app }) => app.exit(0)).catch(() => { });
await Promise.race([exited, sleep(10000)]);
if (!args.includes('--keep') && existsSync(temp)) {
	try {
		rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
	} catch (error) {
		// on Windows a process that is still closing can lock it
		console.log(`cannot delete ${temp}: ${error.code}`);
	}
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
