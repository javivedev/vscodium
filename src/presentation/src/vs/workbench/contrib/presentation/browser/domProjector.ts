/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { addDisposableListener, isHTMLElement } from '../../../../base/browser/dom.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { Emitter } from '../../../../base/common/event.js';
import { Disposable, DisposableMap, DisposableStore, toDisposable } from '../../../../base/common/lifecycle.js';

export interface IDomProjectorDelegate {
	/**
	 * Called for every element before it is projected.
	 * - `undefined`: project the element and its children
	 * - `null`: leave the element out
	 * - an element: use it instead, its children are not projected
	 */
	replace(source: Element): Element | null | undefined;
	/** Called after the attributes of an element were written. */
	decorate(source: Element, target: Element): void;
	/** Translates a color that is written directly to an element. */
	translateColor(value: string, property: string, source: Element): string;
	/** Translates a token class such as `mtk12`. */
	translateTokenClass(className: string): string;
}

const COLOR_PROPERTIES = ['color', 'background-color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color', 'outline-color', 'fill', 'stroke'];
const COLOR_LITERAL = /#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/i;
export const COLOR_LITERALS = new RegExp(COLOR_LITERAL.source, 'gi');
const SKIPPED_ATTRIBUTES = new Set(['tabindex', 'contenteditable', 'autofocus', 'draggable', 'nonce']);
const TOKEN_CLASS = /^mtk\d+$/;

const PSEUDO_CLASSES: readonly (readonly [RegExp, string])[] = [
	[/:focus-visible/g, '.pm-focus'],
	[/:focus-within/g, '.pm-focus-within'],
	[/:focus/g, '.pm-focus'],
	[/:hover/g, '.pm-hover'],
	[/:active(?![-\w])/g, '.pm-active'],
];

/**
 * The presentation never gets mouse or keyboard input, so pseudo classes that depend on it
 * are replaced with classes that follow the state of the original element.
 */
export function rewritePseudoClasses(css: string): string {
	for (const [pseudo, className] of PSEUDO_CLASSES) {
		css = css.replace(pseudo, className);
	}
	return css;
}

/** What the audience sees for an input. The length of a password is not revealed. */
export function projectInputValue(type: string, value: string): string {
	return type === 'password' ? (value ? '\u2022'.repeat(8) : '') : value;
}

/**
 * Keeps a live projection of DOM nodes in another document. Changes are taken from a mutation
 * observer, so they are applied in order and before the next frame is painted.
 */
export class DomProjector extends Disposable {

	private readonly _onDidProject = this._register(new Emitter<void>());
	/** Fired after a batch of changes was applied. */
	readonly onDidProject = this._onDidProject.event;

	private targets = new WeakMap<Node, Node>();
	private readonly owned = new WeakSet<Node>();
	private readonly observers = this._register(new DisposableMap<Node, DisposableStore>());
	private readonly inputs = new Set<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>();
	private hovered = new Set<Element>();
	private focused = new Set<Element>();
	private active = new Set<Element>();
	private paused = false;

	constructor(
		private readonly targetDocument: Document,
		private readonly delegate: IDomProjectorDelegate,
	) {
		super();
	}

	/** Projects a root and starts to observe it. */
	projectRoot(source: Element): Element {
		const target = this.build(source, true) as Element;
		this.observe(source);
		this.updateFocus();
		return target;
	}

	/** Projects a node that lives below an observed root but inside of a replaced element. */
	project(source: Element): Element {
		return (this.build(source, true) ?? this.targetDocument.importNode(source, false)) as Element;
	}

	getTarget(source: Node): Node | undefined {
		return this.targets.get(source);
	}

	forget(source: Node): void {
		this.targets.delete(source);
	}

	/** Changes are dropped while paused, the projection has to be built again afterwards. */
	pause(): void {
		this.paused = true;
	}

	/** Writes the attributes again, for example because the theme changed. */
	refresh(source: Element): void {
		const target = this.targets.get(source);
		if (target) {
			this.writeAttributes(source, target as Element);
		}
	}

	//#region Build

	private build(source: Node, isRoot = false): Node | null {
		if (source.nodeType === Node.TEXT_NODE) {
			const target = this.targetDocument.createTextNode(source.parentNode?.nodeName === 'STYLE' ? rewritePseudoClasses(source.nodeValue ?? '') : source.nodeValue ?? '');
			return this.remember(source, target);
		}
		if (source.nodeType !== Node.ELEMENT_NODE) {
			return null;
		}

		const element = source as Element;
		const replacement = isRoot ? undefined : this.delegate.replace(element);
		if (replacement !== undefined) {
			return replacement ? this.remember(source, replacement) : null;
		}
		if (element.nodeName === 'SCRIPT') {
			return null;
		}

		const target = this.targetDocument.importNode(element, false);
		this.remember(source, target);
		this.writeAttributes(element, target);

		for (const child of element.childNodes) {
			const childTarget = this.build(child);
			if (childTarget) {
				target.appendChild(childTarget);
			}
		}

		if (element.shadowRoot && !target.shadowRoot) {
			const shadow = target.attachShadow({ mode: 'open' });
			this.remember(element.shadowRoot, shadow);
			for (const child of element.shadowRoot.childNodes) {
				const childTarget = this.build(child);
				if (childTarget) {
					shadow.appendChild(childTarget);
				}
			}
			this.observe(element.shadowRoot);
		}

		if (element.nodeName === 'INPUT' || element.nodeName === 'TEXTAREA' || element.nodeName === 'SELECT') {
			this.inputs.add(element as HTMLInputElement);
			this.writeInput(element as HTMLInputElement);
		} else if (element.nodeName === 'CANVAS') {
			this.writeCanvas(element as HTMLCanvasElement, target as HTMLCanvasElement);
		}
		if (element.scrollTop || element.scrollLeft) {
			// can only be applied once the target is part of the document
			mainWindow.queueMicrotask(() => this.writeScroll(element));
		}
		return target;
	}

	private remember<T extends Node>(source: Node, target: T): T {
		this.targets.set(source, target);
		this.owned.add(target);
		return target;
	}

	//#endregion

	//#region Attributes

	private writeAttributes(source: Element, target: Element): void {
		if (this.isReplaced(source)) {
			return;
		}
		for (const name of target.getAttributeNames()) {
			if (!source.hasAttribute(name)) {
				target.removeAttribute(name);
			}
		}
		for (const { name, value } of source.attributes) {
			if (SKIPPED_ATTRIBUTES.has(name) || name.startsWith('on')) {
				target.removeAttribute(name);
			} else if (name === 'class' || name === 'style') {
				continue;
			} else if (target.getAttribute(name) !== value) {
				target.setAttribute(name, value);
			}
		}
		this.writeClass(source, target);
		this.writeStyle(source, target);
		this.delegate.decorate(source, target);
	}

	private writeClass(source: Element, target: Element): void {
		if (this.isReplaced(source)) {
			return;
		}
		let value = source.getAttribute('class') ?? '';
		if (value.includes('mtk')) {
			value = value.split(' ').map(c => TOKEN_CLASS.test(c) ? this.delegate.translateTokenClass(c) : c).join(' ');
		}
		if (this.hovered.has(source)) { value += ' pm-hover'; }
		if (this.active.has(source)) { value += ' pm-active'; }
		if (this.focused.has(source)) {
			value += ' pm-focus-within';
			if (this.focusedElement === source) { value += ' pm-focus'; }
		}
		if (!value && !source.hasAttribute('class')) {
			target.removeAttribute('class');
		} else if (target.getAttribute('class') !== value) {
			target.setAttribute('class', value);
		}
	}

	private writeStyle(source: Element, target: Element): void {
		const css = source.getAttribute('style');
		if (css === null) {
			target.removeAttribute('style');
			return;
		}
		target.setAttribute('style', css);

		const sourceStyle = (source as HTMLElement).style;
		const targetStyle = (target as HTMLElement).style;
		if (!sourceStyle || !/rgb|#/.test(css)) {
			return;
		}
		for (const property of new Set([...COLOR_PROPERTIES, ...Array.from(sourceStyle)])) {
			const value = sourceStyle.getPropertyValue(property).trim();
			if (!value || value.includes('url(') || !COLOR_LITERAL.test(value)) {
				continue;
			}
			const translated = value.replace(COLOR_LITERALS, color => this.delegate.translateColor(color, property, source));
			if (translated !== value) {
				targetStyle.setProperty(property, translated, sourceStyle.getPropertyPriority(property));
			}
		}
	}

	private writeInput(source: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): void {
		const target = this.targets.get(source) as HTMLInputElement & HTMLSelectElement | undefined;
		if (!target) {
			return;
		}
		if (source.nodeName === 'SELECT') {
			if (target.selectedIndex !== (source as HTMLSelectElement).selectedIndex) {
				target.selectedIndex = (source as HTMLSelectElement).selectedIndex;
			}
			return;
		}
		const value = projectInputValue(source.type, source.value);
		if (target.value !== value) {
			target.value = value;
		}
		if (source.nodeName === 'INPUT' && target.checked !== (source as HTMLInputElement).checked) {
			target.checked = (source as HTMLInputElement).checked;
		}
		if (target.scrollLeft !== source.scrollLeft) {
			target.scrollLeft = source.scrollLeft;
		}
	}

	private writeCanvas(source: HTMLCanvasElement, target: HTMLCanvasElement): void {
		target.width = source.width;
		target.height = source.height;
		if (source.width && source.height) {
			target.getContext('2d')?.drawImage(source, 0, 0);
		}
	}

	private writeScroll(source: Element): void {
		const target = this.targets.get(source) as Element | undefined;
		if (target) {
			target.scrollTop = source.scrollTop;
			target.scrollLeft = source.scrollLeft;
		}
	}

	//#endregion

	//#region Observe

	private observe(root: Node): void {
		if (this.observers.has(root)) {
			return;
		}
		const store = new DisposableStore();
		this.observers.set(root, store);

		const observer = new MutationObserver(records => this.handleMutations(records));
		observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
		store.add(toDisposable(() => observer.disconnect()));

		store.add(addDisposableListener(root, 'scroll', e => { if (!this.paused) { this.writeScroll(e.target as Element); } }, { capture: true, passive: true }));
		store.add(addDisposableListener(root, 'input', () => this.flushInputs(), true));
		store.add(addDisposableListener(root, 'change', () => this.flushInputs(), true));

		if (root.nodeType === Node.ELEMENT_NODE) {
			const sourceDocument = root.ownerDocument!;
			store.add(addDisposableListener(sourceDocument, 'pointerover', e => this.updateHover(e.composedPath()), { capture: true, passive: true }));
			store.add(addDisposableListener(sourceDocument, 'pointerleave', () => this.updateHover([]), { passive: true }));
			store.add(addDisposableListener(sourceDocument, 'pointerdown', e => this.updateState('active', e.composedPath()), { capture: true, passive: true }));
			store.add(addDisposableListener(sourceDocument, 'pointerup', () => this.updateState('active', []), { capture: true, passive: true }));
			store.add(addDisposableListener(sourceDocument, 'focusin', () => this.updateFocus(), true));
			store.add(addDisposableListener(sourceDocument, 'focusout', () => mainWindow.queueMicrotask(() => this.updateFocus()), true));
		}
	}

	private handleMutations(records: MutationRecord[]): void {
		if (this.paused) {
			return;
		}
		const children = new Set<Node>();
		const attributes = new Set<Element>();
		const texts = new Set<Node>();
		for (const record of records) {
			if (!this.targets.has(record.target)) {
				continue;
			}
			switch (record.type) {
				case 'childList': children.add(record.target); break;
				case 'attributes': attributes.add(record.target as Element); break;
				case 'characterData': texts.add(record.target); break;
			}
		}

		for (const node of children) {
			this.reconcile(node);
		}
		for (const element of attributes) {
			this.refresh(element);
		}
		for (const node of texts) {
			const target = this.targets.get(node);
			if (target) {
				target.nodeValue = node.parentNode?.nodeName === 'STYLE' ? rewritePseudoClasses(node.nodeValue ?? '') : node.nodeValue;
			}
		}
		this.flushInputs();
		if (children.size || attributes.size || texts.size) {
			this._onDidProject.fire();
		}
	}

	/** Brings the children of a projected node in line, whatever happened to them. */
	private reconcile(source: Node): void {
		const target = this.targets.get(source);
		if (!target || (source.nodeType === Node.ELEMENT_NODE && this.isReplaced(source as Element))) {
			return;
		}

		const wanted = new Set<Node>();
		const ordered: Node[] = [];
		for (const child of source.childNodes) {
			const known = this.targets.get(child);
			const childTarget = known ?? this.build(child);
			if (childTarget) {
				if (known && known.parentNode !== target) {
					// changes are not observed while a node is not part of the document
					this.resync(child);
				}
				wanted.add(childTarget);
				ordered.push(childTarget);
			}
		}

		for (const child of Array.from(target.childNodes)) {
			if (this.owned.has(child) && !wanted.has(child)) {
				child.remove();
			}
		}

		// nodes that were added by somebody else stay at the end
		let next: ChildNode | null = target.firstChild;
		for (const child of ordered) {
			if (child === next) {
				next = next.nextSibling;
			} else {
				target.insertBefore(child, next);
			}
		}
	}

	/** Components keep removed nodes to use them again, often with other contents. */
	private resync(source: Node): void {
		const target = this.targets.get(source);
		if (!target) {
			return;
		}
		if (source.nodeType === Node.TEXT_NODE) {
			const value = source.parentNode?.nodeName === 'STYLE' ? rewritePseudoClasses(source.nodeValue ?? '') : source.nodeValue;
			if (target.nodeValue !== value) {
				target.nodeValue = value;
			}
			return;
		}
		if (source.nodeType !== Node.ELEMENT_NODE || this.isReplaced(source as Element)) {
			return;
		}
		this.writeAttributes(source as Element, target as Element);
		if (source.nodeName === 'CANVAS') {
			this.writeCanvas(source as HTMLCanvasElement, target as HTMLCanvasElement);
		}
		this.reconcile(source);
		for (const child of source.childNodes) {
			this.resync(child);
		}
	}

	private readonly replaced = new WeakSet<Element>();

	markReplaced(source: Element): void {
		this.replaced.add(source);
	}

	private isReplaced(source: Element): boolean {
		return this.replaced.has(source);
	}

	/** Values of inputs can change without any event. */
	flushInputs(): void {
		if (this.paused) {
			return;
		}
		for (const input of this.inputs) {
			if (!input.isConnected) {
				this.inputs.delete(input);
				this.targets.delete(input);
			} else {
				this.writeInput(input);
			}
		}
	}

	//#endregion

	//#region Pointer and focus

	private focusedElement: Element | undefined;

	private updateHover(path: EventTarget[]): void {
		this.updateState('hovered', path);
	}

	private updateFocus(): void {
		let element: Element | null = mainWindow.document.activeElement;
		while (element?.shadowRoot?.activeElement) {
			element = element.shadowRoot.activeElement;
		}
		const previous = this.focusedElement;
		this.focusedElement = element ?? undefined;
		const path: Element[] = [];
		for (let current: Node | null = element; current; current = current.parentNode ?? (current as ShadowRoot).host ?? null) {
			if (current.nodeType === Node.ELEMENT_NODE) {
				path.push(current as Element);
			}
		}
		this.updateState('focused', path, previous);
	}

	private updateState(kind: 'hovered' | 'focused' | 'active', path: readonly EventTarget[], extra?: Element): void {
		if (this.paused) {
			return;
		}
		const before = this[kind];
		const now = new Set<Element>(path.filter((e): e is Element => (e as Node).nodeType === Node.ELEMENT_NODE));
		this[kind] = now;
		const changed = new Set<Element>();
		before.forEach(e => { if (!now.has(e)) { changed.add(e); } });
		now.forEach(e => { if (!before.has(e)) { changed.add(e); } });
		if (extra) { changed.add(extra); }
		if (kind === 'focused' && this.focusedElement) { changed.add(this.focusedElement); }
		for (const element of changed) {
			const target = this.targets.get(element);
			if (target && isHTMLElement(element)) {
				this.writeClass(element, target as Element);
				this.delegate.decorate(element, target as Element);
			}
		}
	}

	//#endregion

	override dispose(): void {
		super.dispose();
		this.targets = new WeakMap();
		this.inputs.clear();
	}
}
