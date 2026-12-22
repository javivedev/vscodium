/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { WebContents } from 'electron';
import { IWebviewSnapshot } from '../common/webviewSnapshot.js';

/**
 * Runs in the outer frame of a web view, which belongs to the workbench. The contents are in an
 * inner frame of the same origin. Only reads the document. Has to be a string, because
 * functions are changed when the sources are bundled.
 */
const SNAPSHOT_SCRIPT = String.raw`(reset => {
	const KEY = '__presentationSnapshot';
	const create = () => {
		const SKIPPED = new Set(['SCRIPT', 'NOSCRIPT', 'META', 'BASE', 'TITLE', 'TEMPLATE']);
		let doc, observer, ids, nextId = 1, full = true, waiter, timer, adopted = '';
		let children, attributes, texts, states, removed, scrolled;
		const canvases = new Map();
		// a shadow root can be attached later, which does not cause any event
		const hosts = new Set();
		const images = new WeakMap();
		const clear = () => { children = new Set(); attributes = new Set(); texts = new Set(); states = new Set(); removed = new Set(); scrolled = false; };
		clear();

		const idOf = node => { let id = ids.get(node); if (!id) { ids.set(node, id = nextId++); } return id; };
		const isSkipped = node => node.nodeType === 1 ? SKIPPED.has(node.nodeName.toUpperCase()) || (node.nodeName === 'LINK' && !/stylesheet/i.test(node.rel)) : node.nodeType !== 3;
		const canvasData = canvas => { try { return canvas.width && canvas.height ? canvas.toDataURL() : ''; } catch { return ''; } };
		const cssOf = sheet => { try { return Array.from(sheet.cssRules, r => r.cssText).join('\n'); } catch { return ''; } };

		// urls of blobs only work in this web view
		const imageData = image => {
			const known = images.get(image);
			if (known && known.src === image.src) { return known.data; }
			if (!image.complete || !image.naturalWidth) { return ''; }
			let data = '';
			try {
				const canvas = document.createElement('canvas');
				canvas.width = image.naturalWidth;
				canvas.height = image.naturalHeight;
				canvas.getContext('2d').drawImage(image, 0, 0);
				data = canvas.toDataURL();
			} catch { }
			images.set(image, { src: image.src, data });
			return data;
		};

		const attributesOf = node => {
			const result = [];
			for (const { name, value } of node.attributes) {
				if (/^on/i.test(name) || name === 'nonce' || name === 'srcset' || name === 'srcdoc' || name === 'value') { continue; }
				if (name === 'src' || (name === 'href' && node.nodeName === 'LINK')) {
					if (node.nodeName === 'IMG') {
						result.push(['src', node.src.startsWith('blob:') ? imageData(node) : node.src]);
					} else if (node.nodeName === 'LINK') {
						result.push(['href', node.href]);
					}
					continue;
				}
				result.push([name, value]);
			}
			return result;
		};

		const stateOf = node => {
			const state = {};
			if (node.nodeName === 'INPUT' || node.nodeName === 'TEXTAREA' || node.nodeName === 'SELECT') {
				state.value = node.type === 'password' ? '\u2022'.repeat(node.value ? 8 : 0) : node.type === 'file' ? '' : node.value;
				if (node.nodeName === 'INPUT') { state.checked = node.checked; }
			}
			if (node.nodeName === 'CANVAS') {
				state.canvas = canvasData(node);
				canvases.set(node, state.canvas);
			}
			if (node.scrollTop || node.scrollLeft) { state.scroll = [node.scrollLeft, node.scrollTop]; }
			return state;
		};

		const serializeShadow = root => {
			observe(root);
			const styles = Array.from(root.adoptedStyleSheets, sheet => ({ id: nextId++, name: 'style', attributes: [['class', 'presentation-adopted']], css: cssOf(sheet) }));
			return { id: idOf(root), children: [...styles, ...Array.from(root.childNodes).filter(n => !isSkipped(n)).map(serialize)] };
		};

		const serialize = node => {
			const id = idOf(node);
			if (node.nodeType === 3) { return { id, text: node.data }; }
			const result = { id, name: node.localName, attributes: attributesOf(node) };
			if (node.namespaceURI !== 'http://www.w3.org/1999/xhtml') { result.namespace = node.namespaceURI; }
			if (node.nodeName === 'STYLE' && !node.textContent.trim() && node.sheet) {
				result.css = cssOf(node.sheet);
			} else if (node.nodeName !== 'IFRAME') {
				result.children = Array.from(node.childNodes).filter(n => !isSkipped(n)).map(serialize);
			}
			if (node.shadowRoot) {
				result.shadow = serializeShadow(node.shadowRoot);
			} else if (!node.firstElementChild && (node.localName === 'div' || node.localName.includes('-'))) {
				hosts.add(node);
			}
			const state = stateOf(node);
			if (Object.keys(state).length) { result.state = state; }
			return result;
		};

		const forget = node => {
			const id = ids.get(node);
			if (id) { ids.delete(node); removed.add(id); }
			canvases.delete(node);
			hosts.delete(node);
			node.childNodes.forEach(forget);
			if (node.shadowRoot) { forget(node.shadowRoot); }
		};

		const hasNewShadow = () => { for (const node of hosts) { if (node.shadowRoot) { return true; } } return false; };
		const hasChanges = () => full || scrolled || children.size || attributes.size || texts.size || states.size || hasNewShadow();

		const notify = () => {
			if (waiter && !timer && hasChanges()) {
				timer = setTimeout(() => {
					timer = undefined;
					const resolve = waiter;
					waiter = undefined;
					resolve?.(flush());
				}, 16);
			}
		};

		const flush = () => {
			if (!doc?.documentElement) { return null; }
			const element = doc.scrollingElement ?? doc.documentElement;
			const result = { changes: [], scroll: [element.scrollLeft, element.scrollTop, element.scrollWidth - element.clientWidth, element.scrollHeight - element.clientHeight] };
			if (full) {
				ids = new WeakMap();
				canvases.clear();
				hosts.clear();
				clear();
				full = false;
				result.root = serialize(doc.documentElement);
			} else {
				for (const node of children) {
					if (!ids.has(node) || !node.isConnected) { continue; }
					if (node.nodeName === 'STYLE' && !node.textContent.trim() && node.sheet) {
						result.changes.push({ id: ids.get(node), css: cssOf(node.sheet) });
						continue;
					}
					result.changes.push({ id: ids.get(node), children: Array.from(node.childNodes).filter(n => !isSkipped(n)).map(n => ids.get(n) ?? serialize(n)) });
				}
				for (const node of hosts) {
					if (node.shadowRoot) {
						hosts.delete(node);
						result.changes.push({ id: ids.get(node), shadow: serializeShadow(node.shadowRoot) });
					}
				}
				for (const node of attributes) { if (ids.has(node)) { result.changes.push({ id: ids.get(node), attributes: attributesOf(node) }); } }
				for (const node of texts) { if (ids.has(node)) { result.changes.push({ id: ids.get(node), text: node.data }); } }
				for (const node of states) { if (ids.has(node)) { result.changes.push({ id: ids.get(node), state: { scroll: [node.scrollLeft, node.scrollTop], ...stateOf(node) } }); } }
			}
			const styles = Array.from(doc.adoptedStyleSheets ?? [], cssOf).join('\n');
			if (result.root || styles !== adopted) { result.adoptedStyles = adopted = styles; }
			result.removed = Array.from(removed);
			clear();
			return result;
		};

		const observe = root => {
			observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
			if (root !== doc) {
				root.addEventListener('scroll', onScroll, { capture: true, passive: true });
			}
		};
		const onScroll = e => {
			if (e.target === doc || e.target === doc.documentElement || e.target === doc.body) { scrolled = true; } else { states.add(e.target); }
			notify();
		};
		const onInput = e => { const target = e.composedPath()[0]; if (target?.nodeType === 1) { states.add(target); notify(); } };
		const onLoad = e => { if (e.target?.nodeName === 'IMG' && e.target.src.startsWith('blob:')) { attributes.add(e.target); notify(); } };

		const attach = () => {
			const current = document.getElementById('active-frame')?.contentDocument;
			if (!current || current === doc) { return; }
			doc = current;
			full = true;
			observer?.disconnect();
			observer = new MutationObserver(records => {
				for (const { type, target, removedNodes } of records) {
					if (type === 'childList') { children.add(target); } else if (type === 'attributes') { attributes.add(target); } else { texts.add(target); }
					for (const node of removedNodes) { if (!node.isConnected) { forget(node); } }
				}
				notify();
			});
			ids = new WeakMap();
			observe(doc);
			doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
			for (const type of ['input', 'change']) { doc.addEventListener(type, onInput, { capture: true, passive: true }); }
			doc.addEventListener('load', onLoad, { capture: true });
			doc.defaultView?.addEventListener('resize', () => { scrolled = true; notify(); });
			notify();
		};
		new MutationObserver(attach).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['id'] });

		// drawing on a canvas does not cause any event
		setInterval(() => {
			if (!waiter) { return; }
			for (const [canvas, data] of canvases) {
				if (canvas.width * canvas.height < 8e6 && canvasData(canvas) !== data) { states.add(canvas); }
			}
			notify();
		}, 500);

		return {
			next: reset => new Promise(resolve => {
				waiter?.(null);
				waiter = resolve;
				attach();
				full ||= reset;
				notify();
				setTimeout(() => { if (waiter === resolve) { waiter = undefined; resolve(null); } }, 20000);
			})
		};
	};
	return (window[KEY] ??= create()).next(reset);
})`;

/** Resolves when the contents changed, or with `undefined` after some time without changes. */
export async function getWebviewSnapshot(contents: WebContents, frameName: string, reset: boolean): Promise<IWebviewSnapshot | undefined> {
	const frame = contents.isDestroyed() ? undefined : contents.mainFrame.framesInSubtree?.find(f => f.name === frameName);
	if (!frame || !frame.url.startsWith('vscode-webview://')) {
		return undefined;
	}
	return (await frame.executeJavaScript(`${SNAPSHOT_SCRIPT}(${reset === true})`) as IWebviewSnapshot | null) ?? undefined;
}
