/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { $ } from '../../../../../base/browser/dom.js';
import { mainWindow } from '../../../../../base/browser/window.js';
import { Event } from '../../../../../base/common/event.js';
import { DisposableStore, toDisposable } from '../../../../../base/common/lifecycle.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { DomProjector, IDomProjectorDelegate, projectInputValue, rewritePseudoClasses } from '../../browser/domProjector.js';
import { toWebviewResource } from '../../browser/webviewMirror.js';
import { isAuthenticationText } from '../../browser/workbenchProjector.js';

suite('Presentation - DomProjector', () => {

	const store = new DisposableStore();
	teardown(() => store.clear());
	ensureNoDisposablesAreLeakedInTestSuite();

	const delegate: IDomProjectorDelegate = {
		replace: element => element.classList.contains('replace') ? $('b') : element.classList.contains('skip') ? null : undefined,
		decorate: () => { },
		translateColor: () => 'rgb(1, 2, 3)',
		translateTokenClass: name => `${name}0`,
	};

	function project(source: HTMLElement) {
		mainWindow.document.body.append(source);
		store.add(toDisposable(() => source.remove()));
		const projector = store.add(new DomProjector(mainWindow.document, delegate));
		return { projector, target: projector.projectRoot(source) as HTMLElement };
	}

	test('copies the initial state', () => {
		const source = $('div.root', { title: 'x', tabindex: '0' }, $('span.mtk1', undefined, 'hello'), $('i.replace', undefined, 'secret'), $('i.skip'));
		const { target } = project(source);
		assert.strictEqual(target.outerHTML, '<div class="root" title="x"><span class="mtk10">hello</span><b></b></div>');
	});

	test('reads elements again that changed while they were removed', async () => {
		const [child, sibling] = [$('p', { title: 'old' }, $('b', undefined, 'old')), $('p')];
		const source = $('div', undefined, child, sibling);
		const { projector, target } = project(source);

		const removed = Event.toPromise(projector.onDidProject);
		child.remove();
		await removed;
		child.title = 'new';
		child.firstChild!.textContent = 'new';
		child.append($('i'));

		const added = Event.toPromise(projector.onDidProject);
		source.append(child);
		await added;
		assert.strictEqual(target.innerHTML, '<p></p><p title="new"><b>new</b><i></i></p>');
	});

	test('finds the file of a web view url', () => {
		assert.strictEqual(toWebviewResource('https://file+.vscode-resource.vscode-cdn.net/a/b%20c.css')?.toString(), 'file:///a/b%20c.css');
		assert.strictEqual(toWebviewResource('https://example.com/a.css'), undefined);
		assert.strictEqual(toWebviewResource('data:image/png;base64,AA=='), undefined);
		assert.strictEqual(toWebviewResource('x'), undefined);
	});

	test('follows insertions, moves, removals, text and attributes', async () => {
		const [a, b, c] = [$('p', undefined, 'a'), $('p', undefined, 'b'), $('p', undefined, 'c')];
		const source = $('div', undefined, a, b);
		const { projector, target } = project(source);
		const targetOfB = target.children[1];

		const changed = Event.toPromise(projector.onDidProject);
		source.append(c, a);
		b.textContent = 'B';
		b.className = 'x';
		await changed;
		assert.strictEqual(target.innerHTML, '<p class="x">B</p><p>c</p><p>a</p>');
		assert.strictEqual(target.children[0], targetOfB, 'elements are reused');

		const removed = Event.toPromise(projector.onDidProject);
		c.remove();
		await removed;
		assert.strictEqual(target.innerHTML, '<p class="x">B</p><p>a</p>');
	});

	test('replaced elements keep their own classes', () => {
		const replaced = $('i.replace');
		const { projector, target } = project($('div', undefined, replaced));
		projector.markReplaced(replaced);
		projector.refresh(replaced);
		assert.strictEqual(target.innerHTML, '<b></b>');
	});

	test('nothing changes while paused', async () => {
		const source = $('div', undefined, 'before');
		const { projector, target } = project(source);
		projector.pause();
		source.textContent = 'after';
		await new Promise(resolve => setTimeout(resolve, 20));
		assert.strictEqual(target.textContent, 'before');
	});

	test('translates colors that are written to elements', () => {
		const source = $('div');
		source.setAttribute('style', 'color: rgb(9, 9, 9); --custom: #202020; background-color: var(--other, #181818); width: 3px');
		const { target } = project(source);
		assert.strictEqual(target.style.color, 'rgb(1, 2, 3)');
		assert.strictEqual(target.style.getPropertyValue('--custom').trim(), 'rgb(1, 2, 3)');
		assert.strictEqual(target.style.getPropertyValue('background-color'), 'var(--other, rgb(1, 2, 3))');
		assert.strictEqual(target.style.width, '3px');
	});

	test('passwords are never copied', () => {
		assert.strictEqual(projectInputValue('text', 'abc'), 'abc');
		assert.strictEqual(projectInputValue('password', 'abc'), projectInputValue('password', 'something longer'));
		const input = $('input') as HTMLInputElement;
		input.type = 'password';
		input.value = 'hunter2';
		const { target } = project($('div', undefined, input));
		assert.ok(!(target.firstElementChild as HTMLInputElement).value.includes('hunter2'));
	});

	test('pseudo classes', () => {
		assert.strictEqual(rewritePseudoClasses('a:hover, b:focus-within c:focus-visible, d:active, e:focus {}'), 'a.pm-hover, b.pm-focus-within c.pm-focus, d.pm-active, e.pm-focus {}');
	});

	test('authentication dialogs', () => {
		assert.ok(isAuthenticationText('The extension wants to sign in using GitHub.'));
		assert.ok(isAuthenticationText('Escribe tu contraseña de git'));
		assert.ok(!isAuthenticationText('Do you want to save the changes you made to app.ts?'));
	});
});
