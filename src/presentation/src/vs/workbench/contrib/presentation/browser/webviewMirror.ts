/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener } from '../../../../base/browser/dom.js';
import { createTrustedTypesPolicy } from '../../../../base/browser/trustedTypes.js';
import { timeout } from '../../../../base/common/async.js';
import { VSBuffer } from '../../../../base/common/buffer.js';
import { Disposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { getMediaMime } from '../../../../base/common/mime.js';
import { URI } from '../../../../base/common/uri.js';
import { IFileService } from '../../../../platform/files/common/files.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { ServiceCollection } from '../../../../platform/instantiation/common/serviceCollection.js';
import { ILogService } from '../../../../platform/log/common/log.js';
import { IWebviewSnapshot, IWebviewSnapshotNode, IWebviewSnapshotShadow, IWebviewSnapshotState } from '../../../../platform/native/common/webviewSnapshot.js';
import { IWorkbenchThemeService } from '../../../services/themes/common/workbenchThemeService.js';
import { WebviewThemeDataProvider } from '../../webview/browser/themeing.js';
import { decodeAuthority, webviewRootResourceAuthority } from '../../webview/common/webview.js';
import { COLOR_LITERALS } from './domProjector.js';
import { PresentationTheme } from './presentationTheme.js';

/** Resolves when the web view changed, or with `undefined` after some time without changes. */
export type WebviewSnapshotProvider = (frameName: string, reset: boolean) => Promise<IWebviewSnapshot | undefined>;

const ttPolicy = createTrustedTypesPolicy('presentationWebview', { createHTML: value => value });

const EMPTY_DOCUMENT = '<!DOCTYPE html><html><head></head><body></body></html>';

/**
 * Windows without a url use the quirks mode of browsers, where for example heights in percent
 * have another meaning than in the main window. Has to be called before the window is used.
 */
export function useStandardsMode(window: Window): void {
	window.document.open();
	window.document.write((ttPolicy?.createHTML(EMPTY_DOCUMENT) ?? EMPTY_DOCUMENT) as string);
	window.document.close();
}

const FONT_FACE = /@font-face\s*\{[^}]*\}/g;
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)/g;
const TOKEN_RULE = /\.mtk\d+\s*\{/;
const TOKEN_CLASS = /^mtk\d+$/;

interface IFont {
	readonly family: string;
	readonly descriptors: FontFaceDescriptors;
	readonly data: ArrayBuffer;
}

/** The file that a url of a web view refers to. */
export function toWebviewResource(url: string): URI | undefined {
	let parsed: URI;
	try {
		parsed = URI.parse(url, true);
	} catch {
		return undefined;
	}
	const suffix = `.${webviewRootResourceAuthority}`;
	const separator = parsed.authority.indexOf('+');
	if (parsed.scheme !== 'https' || !parsed.authority.endsWith(suffix) || separator < 1) {
		return undefined;
	}
	return URI.from({
		scheme: parsed.authority.substring(0, separator),
		authority: decodeAuthority(parsed.authority.substring(separator + 1, parsed.authority.length - suffix.length)),
		path: parsed.path,
	});
}

/** Files that web views use. Only web views themselves can load their urls. */
export class WebviewResources extends Disposable {

	private readonly urls = new Map<string, Promise<string | undefined>>();
	private readonly styles = new Map<string, Promise<string>>();

	constructor(
		@IFileService private readonly fileService: IFileService,
		@ILogService private readonly logService: ILogService,
	) {
		super();
	}

	private async read(url: string): Promise<VSBuffer | undefined> {
		const resource = toWebviewResource(url);
		if (!resource) {
			return undefined;
		}
		try {
			return (await this.fileService.readFile(resource)).value;
		} catch (error) {
			this.logService.trace('[presentation] cannot read resource of web view', url, error);
			return undefined;
		}
	}

	/** Creates a url that works in the presentation window. */
	toUrl(url: string): Promise<string | undefined> {
		let result = this.urls.get(url);
		if (!result) {
			result = this.read(url).then(data => {
				if (!data || this._store.isDisposed) {
					return undefined;
				}
				const created = URL.createObjectURL(new Blob([data.buffer as Uint8Array<ArrayBuffer>], { type: getMediaMime(URI.parse(url).path) }));
				this._register(toDisposable(() => URL.revokeObjectURL(created)));
				return created;
			});
			this.urls.set(url, result);
		}
		return result;
	}

	readStyle(url: string): Promise<string> {
		let result = this.styles.get(url);
		if (!result) {
			result = this.read(url).then(data => data?.toString() ?? '');
			this.styles.set(url, result);
		}
		return result;
	}

	async readFont(url: string): Promise<ArrayBuffer | undefined> {
		const data = url.startsWith('data:') ? undefined : await this.read(url);
		return data && new Uint8Array(data.buffer).buffer;
	}
}

/**
 * Shows the contents of a web view. The document is copied without its scripts, so nothing
 * of an extension or of a notebook runs twice.
 */
export class WebviewMirror extends Disposable {

	readonly element: HTMLIFrameElement;

	private readonly nodes = new Map<number, Node>();
	private readonly styleSources = new WeakMap<Element, string>();
	private readonly fonts = new Map<string, IFont>();
	private readonly themeData: WebviewThemeDataProvider;
	private generation = 0;

	constructor(
		private readonly theme: PresentationTheme,
		private readonly source: Element,
		private readonly resources: WebviewResources,
		private readonly snapshots: WebviewSnapshotProvider,
		@IInstantiationService instantiationService: IInstantiationService,
		@ILogService private readonly logService: ILogService,
	) {
		super();

		// the provider only needs the current color theme
		const scoped = this._register(instantiationService.createChild(new ServiceCollection([IWorkbenchThemeService, theme as unknown as IWorkbenchThemeService])));
		this.themeData = this._register(scoped.createInstance(WebviewThemeDataProvider));

		this.element = $('iframe.presentation-webview') as HTMLIFrameElement;
		this.element.setAttribute('sandbox', 'allow-same-origin');
		this.element.srcdoc = (ttPolicy?.createHTML(EMPTY_DOCUMENT) ?? EMPTY_DOCUMENT) as string;

		// also happens when the element is moved
		this._register(addDisposableListener(this.element, 'load', () => void this.follow()));
		this._register(theme.onDidColorThemeChange(() => void this.follow()));
		this._register(toDisposable(() => this.generation++));
	}

	private get document(): Document | null {
		return this.element.contentDocument;
	}

	private async follow(): Promise<void> {
		const generation = ++this.generation;
		let reset = true;
		while (generation === this.generation && this.element.isConnected) {
			let snapshot: IWebviewSnapshot | undefined;
			try {
				snapshot = await this.snapshots(this.source.getAttribute('name') ?? '', reset);
			} catch (error) {
				this.logService.trace('[presentation] web view is not available', error);
			}
			if (generation !== this.generation) {
				return;
			}
			if (!snapshot) {
				await timeout(200);
				continue;
			}
			try {
				this.apply(snapshot);
				reset = false;
			} catch (error) {
				this.logService.error('[presentation] cannot show web view', error);
				reset = true;
				await timeout(1000);
			}
		}
	}

	//#region Apply

	private apply(snapshot: IWebviewSnapshot): void {
		const doc = this.document;
		if (!doc) {
			return;
		}
		if (snapshot.root) {
			this.nodes.clear();
			this.fonts.clear();
			doc.fonts.clear();
			doc.replaceChild(this.build(doc, snapshot.root), doc.documentElement);
			this.applyStates(snapshot.root);
		}
		for (const change of snapshot.changes) {
			const node = this.nodes.get(change.id);
			if (!node) {
				continue;
			}
			if (change.text !== undefined) {
				node.nodeValue = change.text;
				if (node.parentNode?.nodeName === 'STYLE') {
					this.updateStyle(node.parentNode as Element);
				}
			}
			if (change.attributes) {
				this.writeAttributes(node as Element, change.attributes);
			}
			if (change.css !== undefined) {
				this.setStyle(node as Element, change.css);
			}
			if (change.children) {
				this.reconcile(doc, node, change.children);
			}
			if (change.shadow) {
				this.buildShadow(doc, node as Element, change.shadow);
				change.shadow.children.forEach(child => this.applyStates(child));
			}
			if (change.state) {
				this.applyState(node as HTMLElement, change.state);
			}
		}
		for (const id of snapshot.removed) {
			this.nodes.delete(id);
		}
		if (snapshot.adoptedStyles !== undefined) {
			// eslint-disable-next-line no-restricted-syntax
			let style = doc.head?.querySelector(':scope > style.presentation-adopted');
			if (!style && snapshot.adoptedStyles && doc.head) {
				style = doc.createElement('style');
				style.className = 'presentation-adopted';
				doc.head.append(style);
			}
			if (style) {
				this.setStyle(style, snapshot.adoptedStyles);
			}
		}

		// the text can have another size than in the original
		const scroller = doc.scrollingElement;
		if (scroller) {
			const [left, top, maxLeft, maxTop] = snapshot.scroll;
			scroller.scrollLeft = maxLeft > 0 ? left / maxLeft * (scroller.scrollWidth - scroller.clientWidth) : 0;
			scroller.scrollTop = maxTop > 0 ? top / maxTop * (scroller.scrollHeight - scroller.clientHeight) : 0;
		}
	}

	private build(doc: Document, source: IWebviewSnapshotNode): Node {
		if (source.name === undefined) {
			const text = doc.createTextNode(source.text ?? '');
			this.nodes.set(source.id, text);
			return text;
		}

		// frames of the contents are not followed, linked styles are added as text
		const name = source.name === 'link' ? 'style' : /^(iframe|object|embed)$/.test(source.name) ? 'div' : source.name;
		const element = source.namespace ? doc.createElementNS(source.namespace, name) : doc.createElement(name);
		this.nodes.set(source.id, element);
		this.writeAttributes(element, source.attributes ?? []);
		for (const child of source.children ?? []) {
			element.appendChild(this.build(doc, child));
		}
		if (source.shadow) {
			this.buildShadow(doc, element, source.shadow);
		}
		if (source.name === 'link') {
			const href = source.attributes?.find(([name]) => name === 'href')?.[1];
			if (href) {
				void this.resources.readStyle(href).then(css => this.setStyle(element, css, href));
			}
		} else if (name === 'style') {
			this.setStyle(element, source.css ?? element.textContent ?? '');
		}
		return element;
	}

	private buildShadow(doc: Document, host: Element, source: IWebviewSnapshotShadow): void {
		const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
		this.nodes.set(source.id, shadow);
		for (const child of source.children) {
			shadow.appendChild(this.build(doc, child));
		}
	}

	private reconcile(doc: Document, target: Node, children: readonly (number | IWebviewSnapshotNode)[]): void {
		const added: IWebviewSnapshotNode[] = [];
		const wanted = children.map(child => {
			if (typeof child === 'number') {
				return this.nodes.get(child);
			}
			added.push(child);
			return this.build(doc, child);
		}).filter(node => node !== undefined);
		if (target.nodeName === 'STYLE') {
			this.setStyle(target as Element, wanted.map(n => n.nodeValue ?? '').join(''));
			return;
		}

		const keep = new Set<Node>(wanted);
		for (const child of Array.from(target.childNodes)) {
			if (!keep.has(child) && !(child.nodeType === Node.ELEMENT_NODE && (child as Element).classList.contains('presentation-adopted'))) {
				child.remove();
			}
		}
		let next = target.firstChild;
		for (const child of wanted) {
			if (child === next) {
				next = next.nextSibling;
			} else {
				target.insertBefore(child, next);
			}
		}
		for (const child of added) {
			this.applyStates(child);
		}
	}

	private writeAttributes(target: Element, attributes: readonly (readonly [string, string])[]): void {
		const names = new Set(attributes.map(([name]) => name));
		for (const name of target.getAttributeNames()) {
			if (!names.has(name)) {
				target.removeAttribute(name);
			}
		}
		for (const [name, value] of attributes) {
			if (/^on/i.test(name) || target.nodeName === 'STYLE' && name === 'href') {
				continue;
			}
			let result = value;
			if (name === 'class' && value.includes('mtk')) {
				result = value.split(' ').map(c => TOKEN_CLASS.test(c) ? this.theme.translateTokenClass(c) : c).join(' ');
			}
			if (name === 'src' && toWebviewResource(value)) {
				void this.resources.toUrl(value).then(url => url && target.setAttribute('src', url));
				continue;
			}
			try {
				if (target.getAttribute(name) !== result) {
					target.setAttribute(name, result);
				}
			} catch {
				// names that only the parser of HTML accepts
			}
		}
		if (target.nodeName === 'HTML' || target.nodeName === 'BODY') {
			this.writeTheme(target as HTMLElement);
		}
	}

	private writeTheme(target: HTMLElement): void {
		const { styles, activeTheme, themeId, themeLabel } = this.themeData.getWebviewThemeData();
		if (target.nodeName === 'HTML') {
			for (const name of Array.from(target.style)) {
				if (name.startsWith('--vscode-')) {
					target.style.removeProperty(name);
				} else if (name.startsWith('--')) {
					// notebooks add colors of the active theme with other names
					const value = target.style.getPropertyValue(name);
					target.style.setProperty(name, value.replace(COLOR_LITERALS, color => this.theme.translateColor(color, name, 'editor')));
				}
			}
			for (const [name, value] of Object.entries(styles)) {
				target.style.setProperty(`--${name}`, String(value));
			}
			return;
		}
		target.classList.remove('vscode-light', 'vscode-dark', 'vscode-high-contrast', 'vscode-high-contrast-light');
		target.classList.add(activeTheme);
		target.dataset.vscodeThemeKind = activeTheme;
		target.dataset.vscodeThemeName = themeLabel;
		target.dataset.vscodeThemeId = themeId;
	}

	private applyStates(source: IWebviewSnapshotNode): void {
		if (source.state) {
			const target = this.nodes.get(source.id);
			if (target) {
				this.applyState(target as HTMLElement, source.state);
			}
		}
		source.children?.forEach(child => this.applyStates(child));
		source.shadow?.children.forEach(child => this.applyStates(child));
	}

	private applyState(target: HTMLElement, state: IWebviewSnapshotState): void {
		if (state.value !== undefined) {
			(target as HTMLInputElement).value = state.value;
		}
		if (state.checked !== undefined) {
			(target as HTMLInputElement).checked = state.checked;
		}
		if (state.scroll) {
			target.scrollLeft = state.scroll[0];
			target.scrollTop = state.scroll[1];
		}
		if (state.canvas) {
			const canvas = target as HTMLCanvasElement;
			const image = new Image();
			image.onload = () => {
				canvas.width = image.naturalWidth;
				canvas.height = image.naturalHeight;
				canvas.getContext('2d')?.drawImage(image, 0, 0);
			};
			image.src = state.canvas;
		}
	}

	//#endregion

	//#region Styles

	private updateStyle(style: Element): void {
		const css = Array.from(style.childNodes, n => n.nodeValue ?? '').join('');
		this.setStyle(style, css);
	}

	private setStyle(style: Element, css: string, base?: string): void {
		if (this.styleSources.get(style) === css) {
			return;
		}
		this.styleSources.set(style, css);

		if (TOKEN_RULE.test(css)) {
			css = this.theme.getTokenStyles();
		}
		const fonts = css.match(FONT_FACE) ?? [];
		if (fonts.length) {
			css = css.replace(FONT_FACE, '');
			fonts.forEach(font => void this.addFont(font, base));
		}
		this.writeStyle(style, css);

		const urls = new Map<string, string>();
		for (const match of css.matchAll(CSS_URL)) {
			const url = toAbsolute(match[1] ?? match[2] ?? match[3], base);
			if (url && toWebviewResource(url)) {
				urls.set(match[0], url);
			}
		}
		if (urls.size) {
			const source = this.styleSources.get(style);
			void Promise.all(Array.from(urls, async ([text, url]) => [text, await this.resources.toUrl(url)] as const)).then(resolved => {
				if (this.styleSources.get(style) === source) {
					for (const [text, url] of resolved) {
						css = css.replaceAll(text, url ? `url("${url}")` : 'none');
					}
					this.writeStyle(style, css);
				}
			});
		}
	}

	private writeStyle(style: Element, css: string): void {
		// text nodes are known by their id and must be kept
		const first = style.firstChild;
		if (first) {
			first.nodeValue = css;
			while (first.nextSibling) {
				first.nextSibling.remove();
			}
		} else {
			style.append(css);
		}
	}

	/** Fonts are added as data, because the policy of the window does not allow to load them. */
	private async addFont(rule: string, base: string | undefined): Promise<void> {
		const property = (name: string) => new RegExp(`(?:^|[;{\\s])${name}\\s*:\\s*([^;}]+)`, 'i').exec(rule)?.[1].trim();
		const family = property('font-family')?.replace(/^["']|["']$/g, '');
		const url = Array.from(rule.matchAll(CSS_URL), m => toAbsolute(m[1] ?? m[2] ?? m[3], base))[0];
		if (!family || !url || this.fonts.has(url)) {
			return;
		}
		const generation = this.generation;
		const data = await this.resources.readFont(url);
		if (data && generation === this.generation) {
			const font: IFont = { family, data, descriptors: { weight: property('font-weight') ?? 'normal', style: property('font-style') ?? 'normal' } };
			this.fonts.set(url, font);
			this.showFont(this.document, font);
		}
	}

	private showFont(doc: Document | null, font: IFont): void {
		const type = (doc?.defaultView as (Window & typeof globalThis) | null)?.FontFace;
		if (doc && type) {
			const face = new type(font.family, font.data, font.descriptors);
			doc.fonts.add(face);
			face.load().catch(error => this.logService.trace('[presentation] cannot load font', font.family, error));
		}
	}

	//#endregion

	/** Fills a copy of the element with the current contents, once it is part of a document. */
	copyTo(copy: HTMLIFrameElement): void {
		const contents = this.document?.documentElement;
		if (!contents) {
			return;
		}
		const clone = contents.cloneNode(true) as HTMLElement;
		copyCanvases(contents, clone);
		copyShadowRoots(contents, clone);
		const scroll = this.document?.scrollingElement?.scrollTop ?? 0;
		const fonts = Array.from(this.fonts.values());
		copy.addEventListener('load', () => {
			const doc = copy.contentDocument;
			if (doc) {
				doc.replaceChild(doc.adoptNode(clone), doc.documentElement);
				fonts.forEach(font => this.showFont(doc, font));
				doc.scrollingElement?.scrollTo(0, scroll);
			}
		}, { once: true });
	}
}

function toAbsolute(url: string, base: string | undefined): string | undefined {
	try {
		return new URL(url.trim(), base).href;
	} catch {
		return undefined;
	}
}

export function copyCanvases(from: Element, to: Element): void {
	// eslint-disable-next-line no-restricted-syntax
	const source = from.getElementsByTagName('canvas');
	// eslint-disable-next-line no-restricted-syntax
	const target = to.getElementsByTagName('canvas');
	for (let i = 0; i < source.length; i++) {
		if (source[i].width && source[i].height) {
			target[i].getContext('2d')?.drawImage(source[i], 0, 0);
		}
	}
}

export function copyShadowRoots(from: Element, to: Element): void {
	if (from.shadowRoot && !to.shadowRoot) {
		const shadow = to.attachShadow({ mode: 'open' });
		for (const child of from.shadowRoot.childNodes) {
			shadow.appendChild(child.cloneNode(true));
		}
	}
	for (let i = 0; i < from.children.length && i < to.children.length; i++) {
		copyShadowRoots(from.children[i], to.children[i]);
	}
}
