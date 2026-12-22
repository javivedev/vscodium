/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import './media/presentation.css';
import { getZoomFactor } from '../../../../base/browser/browser.js';
import { $, addDisposableListener, scheduleAtNextAnimationFrame } from '../../../../base/browser/dom.js';
import { CodeWindow, mainWindow } from '../../../../base/browser/window.js';
import { RunOnceScheduler } from '../../../../base/common/async.js';
import { Disposable, DisposableMap, IDisposable, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { ICodeEditorService } from '../../../../editor/browser/services/codeEditorService.js';
import { CodeEditorWidget } from '../../../../editor/browser/widget/codeEditor/codeEditorWidget.js';
import { EDITOR_FONT_DEFAULTS } from '../../../../editor/common/config/fontInfo.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { ILogService } from '../../../../platform/log/common/log.js';
import { IWorkbenchLayoutService } from '../../../services/layout/browser/layoutService.js';
import { ITerminalService } from '../../terminal/browser/terminal.js';
import { AxisMapping, computeChromeScale, getPresentationZoom, IRect, PresentationSettingId } from '../common/presentation.js';
import { DomProjector, IDomProjectorDelegate, rewritePseudoClasses } from './domProjector.js';
import { EditorMirror } from './editorMirror.js';
import { PRESENTATION_ROOT_CLASS, PresentationTheme } from './presentationTheme.js';
import { TerminalMirror } from './terminalMirror.js';
import { copyCanvases, copyShadowRoots, WebviewMirror, WebviewResources, WebviewSnapshotProvider } from './webviewMirror.js';

const AREAS: readonly (readonly [string, string])[] = [
	['.part.sidebar', 'sideBar'], ['.part.auxiliarybar', 'sideBar'], ['.part.activitybar', 'activityBar'], ['.part.titlebar', 'titleBar'],
	['.part.statusbar', 'statusBar'], ['.part.panel', 'panel'], ['.tab', 'tab'], ['.part.editor', 'editorGroupHeader'], ['.quick-input-widget', 'quickInput'],
	['.monaco-menu', 'menu'], ['.notifications-toasts', 'notifications'], ['.notifications-center', 'notifications'],
];

/** Elements placed directly in the workbench that do not belong to its grid. */
const FULL_SIZE_POPUPS = '.monaco-dialog-modal-block, .monaco-modal-editor-block, .monaco-progress-container';

interface IRegion {
	readonly source: HTMLElement;
	readonly from: IRect;
	readonly to: IRect;
	/** Height of a title bar that keeps its proportions. */
	readonly header: number;
}

/** Lists with many editors, which only fit with the font size of the source. */
const EDITOR_LISTS = '.notebook-text-diff-editor, .multiDiffEditor';

/** Contents of a region that keep the layout of the source and are scaled as a whole. */
interface IFittedContent {
	readonly source: HTMLElement;
	/** Position in the presentation. */
	readonly left: number;
	readonly top: number;
	readonly scale: number;
	readonly visible: IRect;
}

/** Contents that float above an editor or view and keep their own layout. */
interface IScaledContent {
	readonly content: HTMLElement;
	readonly scale: number;
	/** The part that is moved up to keep the active cell of a notebook visible. */
	readonly list: HTMLElement | undefined;
	readonly shift: number;
	/** How far a notebook that is wider than its region is moved to the left. */
	readonly shiftX: number;
}

interface IMirror extends IDisposable {
	readonly container: HTMLElement;
	/** Own container for widgets that are larger than the editor. */
	readonly overflow?: HTMLElement;
	layout(width: number, height: number): void;
	resynchronize(): void;
	freeze(): void;
}

const EMPTY_RECT: IRect = { left: 0, top: 0, width: 0, height: 0 };

/**
 * Shows the workbench of the main window in the presentation window.
 *
 * - editors and terminals are original components, connected to the same model or output
 * - everything else is a live projection of the DOM that the original components create
 */
export class WorkbenchProjector extends Disposable implements IDomProjectorDelegate {

	private readonly root: HTMLElement;
	private readonly overlays = $('div.presentation-overlays');
	private readonly overflowWidgets = $('div.monaco-editor.presentation-overflow-widgets');
	private readonly pointer = $('div.presentation-pointer');
	private readonly themeStyle: HTMLStyleElement;
	private readonly interactionStyle: HTMLStyleElement;

	private readonly projector: DomProjector;
	private readonly mirrors = this._register(new DisposableMap<Element, IMirror>());
	private readonly placeholders = new Map<Element, HTMLElement>();
	private readonly frame = this._register(new MutableDisposable<IDisposable>());
	private readonly interactionStyleUpdater = this._register(new RunOnceScheduler(() => this.updateInteractionStyles(), 200));
	private readonly geometry = new WeakMap<Element, Record<string, string>>();
	private readonly flattened = new Set<Element>();
	private readonly webviews = this._register(new DisposableMap<Element, WebviewMirror>());
	private readonly webviewResources: WebviewResources;
	private readonly scaled = new Map<HTMLElement, IScaledContent>();
	private fitted: IFittedContent[] = [];
	private regions: IRegion[] = [];
	private scale = 1;
	private zoom = 1;
	/** Which part of pages that are larger than their region is visible, from 0 to 1. */
	private readonly anchors = new WeakMap<Element, { x: number; y: number }>();
	private isPannable = false;
	private frozen = false;
	private readonly source: HTMLElement;

	constructor(
		private readonly theme: PresentationTheme,
		private readonly targetWindow: CodeWindow,
		private readonly snapshots: WebviewSnapshotProvider,
		@IWorkbenchLayoutService layoutService: IWorkbenchLayoutService,
		@IInstantiationService private readonly instantiationService: IInstantiationService,
		@ICodeEditorService private readonly codeEditorService: ICodeEditorService,
		@ITerminalService private readonly terminalService: ITerminalService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@ILogService private readonly logService: ILogService,
	) {
		super();

		this.source = layoutService.mainContainer;
		this.webviewResources = this._register(instantiationService.createInstance(WebviewResources));
		const targetDocument = targetWindow.document;

		this.themeStyle = targetDocument.head.appendChild(targetDocument.importNode($('style.presentation-theme'), true)) as HTMLStyleElement;
		this.interactionStyle = targetDocument.head.appendChild(targetDocument.importNode($('style.presentation-interaction'), true)) as HTMLStyleElement;
		this._register(toDisposable(() => { this.themeStyle.remove(); this.interactionStyle.remove(); }));
		this.updateTheme();

		this.projector = this._register(new DomProjector(targetDocument, this));
		this.root = this.projector.projectRoot(this.source) as HTMLElement;
		this.root.inert = true;
		this.root.append(this.overlays, this.overflowWidgets, this.pointer);
		targetDocument.body.append(this.root);
		this._register(toDisposable(() => this.root.remove()));

		this._register(this.projector.onDidProject(() => this.scheduleLayout()));
		this._register(theme.onDidColorThemeChange(() => {
			this.updateTheme();
			this.refreshAll();
		}));
		this._register(layoutService.onDidLayoutMainContainer(() => this.scheduleLayout()));
		this._register(addDisposableListener(targetWindow, 'resize', () => this.scheduleLayout()));
		this._register(codeEditorService.onCodeEditorAdd(() => this.scheduleLayout()));
		this._register(codeEditorService.onCodeEditorRemove(() => this.scheduleLayout()));
		this._register(terminalService.onDidChangeInstances(() => this.scheduleLayout()));
		this._register(configurationService.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration('presentation')) {
				this.refreshAll();
				this.scheduleLayout();
			}
		}));

		this._register(addDisposableListener(mainWindow.document, 'pointermove', e => this.updatePointer(e), { capture: true, passive: true }));
		this._register(addDisposableListener(mainWindow.document, 'pointerdown', () => this.pointer.classList.add('pressed'), { capture: true, passive: true }));
		this._register(addDisposableListener(mainWindow.document, 'pointerup', () => this.pointer.classList.remove('pressed'), { capture: true, passive: true }));

		const styleObserver = new MutationObserver(() => this.interactionStyleUpdater.schedule());
		styleObserver.observe(targetDocument.head, { childList: true });
		this._register(toDisposable(() => styleObserver.disconnect()));
		this.interactionStyleUpdater.schedule(0);

		this.layout();
	}

	private enabled(setting: PresentationSettingId): boolean {
		return this.configurationService.getValue<boolean>(setting) !== false;
	}

	//#region Theme

	private updateTheme(): void {
		this.themeStyle.textContent = this.theme.getStyles();

		// styles of the active theme are cloned into every window
		// eslint-disable-next-line no-restricted-syntax
		for (const style of this.targetWindow.document.head.querySelectorAll('style.contributedColorTheme, style.vscode-tokens-styles')) {
			style.setAttribute('media', 'not all');
		}
	}

	private updateInteractionStyles(): void {
		const rules: string[] = [];
		const collect = (list: CSSRuleList): string[] => {
			const result: string[] = [];
			for (const rule of list) {
				const selector = (rule as CSSStyleRule).selectorText;
				if (typeof selector === 'string') {
					if (/:(hover|focus|active)/.test(selector)) {
						result.push(rewritePseudoClasses(rule.cssText));
					}
				} else if ((rule as CSSGroupingRule).cssRules) {
					const inner = collect((rule as CSSGroupingRule).cssRules);
					if (inner.length) {
						result.push(`${rule.cssText.substring(0, rule.cssText.indexOf('{'))}{${inner.join('\n')}}`);
					}
				} else if ((rule as CSSImportRule).styleSheet) {
					result.push(...collect((rule as CSSImportRule).styleSheet!.cssRules));
				}
			}
			return result;
		};
		for (const sheet of this.targetWindow.document.styleSheets) {
			if (sheet.ownerNode === this.interactionStyle || sheet.media.mediaText === 'not all') {
				continue;
			}
			try {
				rules.push(...collect(sheet.cssRules));
			} catch (error) {
				this.logService.trace('[presentation] style sheet is not accessible', sheet.href, error);
			}
		}
		const css = rules.join('\n');
		if (this.interactionStyle.textContent !== css) {
			this.interactionStyle.textContent = css;
		}
	}

	private refreshAll(): void {
		const visit = (element: Element) => {
			if (this.projector.getTarget(element) && !this.placeholders.has(element)) {
				this.projector.refresh(element);
				for (const child of element.children) {
					visit(child);
				}
				for (const child of element.shadowRoot?.children ?? []) {
					visit(child);
				}
			}
		};
		visit(this.source);
	}

	//#endregion

	//#region IDomProjectorDelegate

	replace(source: Element): Element | null | undefined {
		if (source.classList.contains('monaco-editor') && source.getAttribute('role') === 'code') {
			const editor = this.findEditor(source);
			if (editor && !editor.isSimpleWidget) {
				return this.createPlaceholder(source);
			}
			return undefined;
		}
		if (source.classList.contains('xterm') && this.findTerminal(source)) {
			return this.createPlaceholder(source);
		}
		if (source.nodeName === 'IFRAME' || source.nodeName === 'WEBVIEW') {
			if (source.nodeName === 'IFRAME' && source.classList.contains('webview') && this.enabled(PresentationSettingId.SyncEditor)) {
				const webview = this.instantiationService.createInstance(WebviewMirror, this.theme, source, this.webviewResources, this.snapshots);
				this.webviews.set(source, webview);
				this.projector.markReplaced(source);
				return webview.element;
			}
			const notice = $('div.presentation-unavailable');
			notice.textContent = localize('presentation.webview', "This content is only visible on the screen of the presenter.");
			this.projector.markReplaced(source);
			return notice;
		}
		return undefined;
	}

	private createPlaceholder(source: Element): HTMLElement {
		const placeholder = $('div.presentation-placeholder');
		this.projector.markReplaced(source);
		this.placeholders.set(source, placeholder);
		this.scheduleLayout();
		return placeholder;
	}

	decorate(source: Element, target: Element): void {
		if (source === this.source) {
			const own = new Set((source.getAttribute('class') ?? '').split(' ').filter(c => !/^(vs|vs-dark|hc-black|hc-light|vscode-theme-.*)$/.test(c)));
			target.setAttribute('class', [...own, ...this.theme.classNames, PRESENTATION_ROOT_CLASS].join(' '));
			target.removeAttribute('style');
			return;
		}
		if (this.flattened.has(source)) {
			target.classList.add('presentation-flat');
		}
		const geometry = this.geometry.get(source);
		if (geometry) {
			for (const name of Object.keys(geometry)) {
				(target as HTMLElement).style.setProperty(name, geometry[name], 'important');
			}
		}
		if (this.isPrivate(source)) {
			target.classList.add('presentation-private');
		}
	}

	translateColor(value: string, property: string, source: Element): string {
		const area = AREAS.find(([selector]) => source.closest(selector))?.[1] ?? 'editor';
		return this.theme.translateColor(value, property, area);
	}

	translateTokenClass(className: string): string {
		return this.theme.translateTokenClass(className);
	}

	private isPrivate(source: Element): boolean {
		const { classList } = source;
		if (classList.contains('notifications-toasts') || classList.contains('notifications-center')) {
			return !this.enabled(PresentationSettingId.SyncNotifications);
		}
		if (classList.contains('part')) {
			return classList.contains('panel') && !this.enabled(PresentationSettingId.SyncPanels);
		}
		if (source.id === 'workbench.view.explorer') {
			return !this.enabled(PresentationSettingId.SyncExplorer);
		}
		if (source.id === 'workbench.view.scm') {
			return !this.enabled(PresentationSettingId.SyncGit);
		}
		if (this.enabled(PresentationSettingId.HideAuthentication)) {
			if (classList.contains('quick-input-widget')) {
				// eslint-disable-next-line no-restricted-syntax
				return !!source.querySelector('input[type="password"]');
			}
			if (classList.contains('monaco-dialog-modal-block') || classList.contains('notification-toast-container')) {
				return isAuthenticationText(source.textContent ?? '');
			}
		}
		return false;
	}

	//#endregion

	//#region Sources

	private findEditor(node: Element): CodeEditorWidget | undefined {
		return this.codeEditorService.listCodeEditors().find((e): e is CodeEditorWidget => e instanceof CodeEditorWidget && e.getDomNode() === node);
	}

	private findTerminal(node: Element) {
		return this.terminalService.instances.find(i => i.xterm?.raw.element === node);
	}

	//#endregion

	//#region Layout

	private scheduleLayout(): void {
		if (!this.frame.value && !this.frozen) {
			this.frame.value = scheduleAtNextAnimationFrame(mainWindow, () => {
				this.frame.clear();
				this.layout();
			}, -100);
		}
	}

	private layout(): void {
		if (this.frozen) {
			return;
		}
		const sourceRect = this.source.getBoundingClientRect();
		const width = this.targetWindow.innerWidth;
		const height = this.targetWindow.innerHeight;
		if (!sourceRect.width || !sourceRect.height || !width || !height) {
			return;
		}

		this.layoutGrid(sourceRect, width, height);
		this.layoutPopups(sourceRect, width, height);
		this.layoutMirrors();
	}

	private layoutGrid(sourceRect: IRect, width: number, height: number): void {
		// eslint-disable-next-line no-restricted-syntax
		const grid = this.source.querySelector(':scope > .monaco-grid-view');
		if (!grid) {
			return;
		}

		// eslint-disable-next-line no-restricted-syntax
		const parts = Array.from(grid.querySelectorAll<HTMLElement>('.part')).map(source => ({ source, rect: relativeRect(source, sourceRect) }));
		const visible = parts.filter(({ rect }) => rect.width > 0 && rect.height > 0);
		const editor = visible.find(p => p.source.classList.contains('editor'));
		const panel = visible.find(p => p.source.classList.contains('panel'));
		const flexible = union([editor?.rect, panel?.rect]) ?? { ...EMPTY_RECT, width: sourceRect.width, height: sourceRect.height };

		// the zoom of the main window must not change the presentation
		const sourceZoom = getZoomFactor(mainWindow);
		this.zoom = getPresentationZoom(this.configurationService);
		this.scale = computeChromeScale({ width: sourceRect.width * sourceZoom, height: sourceRect.height * sourceZoom }, { width, height }, { width: sourceRect.width - flexible.width, height: sourceRect.height - flexible.height }, this.configurationService.getValue<number>(PresentationSettingId.ZoomLevel) ?? 0, this.zoom);
		const x = new AxisMapping(sourceRect.width, width, flexible.left, flexible.left + flexible.width, this.scale);
		const y = new AxisMapping(sourceRect.height, height, flexible.top, flexible.top + flexible.height, this.scale);
		const map = (rect: IRect): IRect => {
			const left = x.map(rect.left);
			const top = y.map(rect.top);
			return { left, top, width: x.map(rect.left + rect.width) - left, height: y.map(rect.top + rect.height) - top };
		};

		const regions: IRegion[] = [];
		for (const { source, rect } of visible) {
			if (source === editor?.source) {
				this.flatten(source, this.source);
				// eslint-disable-next-line no-restricted-syntax
				for (const group of source.querySelectorAll<HTMLElement>('.editor-group-container')) {
					const groupRect = relativeRect(group, sourceRect);
					if (groupRect.width > 0 && groupRect.height > 0) {
						this.flatten(group.parentElement!, source);
						// eslint-disable-next-line no-restricted-syntax
						const title = group.querySelector(':scope > .title');
						regions.push({ source: group, from: groupRect, to: map(groupRect), header: title?.getBoundingClientRect().height ?? 0 });
					}
				}
			} else {
				this.flatten(source.parentElement!, this.source);
				// eslint-disable-next-line no-restricted-syntax
				const title = source.classList.contains('panel') ? source.querySelector(':scope > .title') : undefined;
				regions.push({ source, from: rect, to: map(rect), header: title?.getBoundingClientRect().height ?? 0 });
			}
		}
		for (const { source, rect } of parts) {
			if (!rect.width || !rect.height) {
				this.setGeometry(source, { display: 'none' });
			}
		}
		this.regions = regions;
		this.fitted = [];
		this.isPannable = false;

		for (const { source, to } of regions) {
			this.setGeometry(source, {
				display: '',
				position: 'absolute',
				left: `${to.left}px`,
				top: `${to.top}px`,
				width: `${to.width / this.scale}px`,
				height: `${to.height / this.scale}px`,
				transform: `scale(${this.scale})`,
				'transform-origin': '0 0',
				overflow: 'hidden',
			});
			this.fitContents(source, to, sourceRect);
			this.follow(source);
		}
	}

	/**
	 * Pages such as the one of an extension calculate the size of their elements with script.
	 * They would be cut off if only the space around them had another size.
	 */
	private fitContents(region: HTMLElement, to: IRect, sourceRect: IRect): void {
		const regionRect = relativeRect(region, sourceRect);
		// eslint-disable-next-line no-restricted-syntax
		for (const content of region.querySelectorAll<HTMLElement>('.editor-instance, .repl')) {
			const rect = relativeRect(content, sourceRect);
			const isFitted = rect.width > 0 && rect.height > 0 && content.childElementCount > 0
				// eslint-disable-next-line no-restricted-syntax
				&& (!!content.querySelector(EDITOR_LISTS) || !Array.from(this.placeholders.keys()).some(p => content.contains(p)));
			if (!isFitted) {
				if (this.geometry.has(content)) {
					this.setGeometry(content, {});
				}
				continue;
			}
			const offsetLeft = (rect.left - regionRect.left) * this.scale;
			const offsetTop = (rect.top - regionRect.top) * this.scale;
			const width = Math.max(1, to.width - offsetLeft);
			const height = Math.max(1, to.height - offsetTop);
			const scale = Math.min(width / rect.width, height / rect.height) * this.zoom;
			const freeWidth = width - rect.width * scale;
			const freeHeight = height - rect.height * scale;
			const anchor = this.getAnchor(content, content.getBoundingClientRect(), content.classList.contains('repl') ? 1 : 0);
			const shiftX = freeWidth < -1 ? freeWidth * anchor.x : freeWidth / 2;
			const shiftY = freeHeight < -1 ? freeHeight * anchor.y : 0;
			this.isPannable ||= freeWidth < -1 || freeHeight < -1;
			const visible = { left: to.left + offsetLeft, top: to.top + offsetTop, width, height };
			const bounds = { left: visible.left + shiftX, top: visible.top + shiftY, width: rect.width * scale, height: rect.height * scale };
			this.setGeometry(content, {
				width: `${rect.width}px`, height: `${rect.height}px`,
				transform: `translate(${shiftX / this.scale}px, ${shiftY / this.scale}px) scale(${scale / this.scale})`, 'transform-origin': '0 0',
				'clip-path': clipTo(bounds, visible, scale)
			});
			this.fitted.push({ source: content, left: bounds.left, top: bounds.top, scale, visible });
		}
	}

	/** Elements between the workbench and a region must not influence its position. */
	private flatten(from: Element, to: Element): void {
		for (let current: Element | null = from; current && current !== to; current = current.parentElement) {
			if (!this.flattened.has(current)) {
				this.flattened.add(current);
				(this.projector.getTarget(current) as Element | undefined)?.classList.add('presentation-flat');
			}
		}
	}

	private setGeometry(source: Element, geometry: Record<string, string>): void {
		const previous = this.geometry.get(source);
		if (previous && Object.keys(geometry).length === Object.keys(previous).length && Object.keys(geometry).every(k => previous[k] === geometry[k])) {
			return;
		}
		this.geometry.set(source, geometry);
		this.projector.refresh(source);
	}

	/** Bars can be larger than the presentation. Keeps the interesting row visible. */
	private follow(source: HTMLElement): void {
		const target = this.projector.getTarget(source) as HTMLElement | undefined;
		if (!target || !(source.classList.contains('sidebar') || source.classList.contains('auxiliarybar') || source.classList.contains('panel'))) {
			return;
		}
		if (target.scrollHeight <= target.clientHeight + 1) {
			target.scrollTop = 0;
			return;
		}
		// eslint-disable-next-line no-restricted-syntax
		const row = target.querySelector<HTMLElement>('.monaco-list-row.pm-hover') ?? target.querySelector<HTMLElement>('.monaco-list-row.focused') ?? target.querySelector<HTMLElement>('.monaco-list-row.selected');
		if (row) {
			const rowRect = row.getBoundingClientRect();
			const rect = target.getBoundingClientRect();
			if (rowRect.top < rect.top) {
				target.scrollTop -= (rect.top - rowRect.top) / this.scale + 8;
			} else if (rowRect.bottom > rect.bottom) {
				target.scrollTop += (rowRect.bottom - rect.bottom) / this.scale + 8;
			}
		}
	}

	private layoutPopups(sourceRect: IRect, width: number, height: number): void {
		const { scale } = this;
		for (const source of this.source.children as HTMLCollectionOf<HTMLElement>) {
			if (source.classList.contains('monaco-grid-view') || !this.projector.getTarget(source) || source.nodeName === 'STYLE') {
				continue;
			}
			if (source.classList.contains('monaco-aria-container')) {
				this.setGeometry(source, { display: 'none' });
				continue;
			}
			if (source.matches(FULL_SIZE_POPUPS)) {
				// editors in a dialog use most of the window, they would not fit with a larger zoom
				const fit = source.classList.contains('monaco-modal-editor-block') ? Math.min(scale, width / sourceRect.width, height / sourceRect.height) : scale;
				this.setGeometry(source, { left: '0', top: '0', width: `${width / fit}px`, height: `${height / fit}px`, transform: `scale(${fit})`, 'transform-origin': '0 0' });
				continue;
			}
			// notebooks and web views float above the editor or view that they belong to
			// eslint-disable-next-line no-restricted-syntax
			const notebook = source.querySelector<HTMLElement>(':scope > .notebookOverlay');
			// eslint-disable-next-line no-restricted-syntax
			if (notebook || source.querySelector('iframe, webview')) {
				this.layoutFloatingContent(source, notebook ?? source.firstElementChild as HTMLElement | null ?? source, !!notebook, sourceRect);
				continue;
			}

			let content: HTMLElement = source;
			let rect = relativeRect(source, sourceRect);
			if (!rect.width || !rect.height) {
				const inner = Array.from((source.shadowRoot ?? source).children as HTMLCollectionOf<HTMLElement>).find(c => c.nodeName !== 'STYLE' && c.getBoundingClientRect().width > 0);
				if (!inner) {
					continue;
				}
				content = inner;
				rect = relativeRect(inner, sourceRect);
			}

			const targetWidth = rect.width * scale;
			const targetHeight = rect.height * scale;
			const isCentered = Math.abs(rect.left + rect.width / 2 - sourceRect.width / 2) < 8;
			const isAtRight = source.className.includes('notifications');
			let { left, top } = isCentered
				? { left: (width - targetWidth) / 2, top: rect.top * scale }
				: isAtRight
					? { left: width - (sourceRect.width - rect.left) * scale, top: height - (sourceRect.height - rect.top) * scale }
					: this.mapPoint(rect.left + sourceRect.left, rect.top + sourceRect.top);
			left = Math.max(0, Math.min(left, width - targetWidth));
			top = Math.max(0, Math.min(top, height - targetHeight));

			if (content === source) {
				this.setGeometry(source, { position: 'absolute', left: `${left}px`, top: `${top}px`, right: 'auto', bottom: 'auto', margin: '0', width: `${rect.width}px`, transform: `scale(${scale})`, 'transform-origin': '0 0' });
			} else {
				this.setGeometry(source, { position: 'absolute', left: '0', top: '0', right: 'auto', bottom: 'auto', width: `${sourceRect.width}px`, height: `${sourceRect.height}px`, transform: `translate(${left - rect.left * scale}px, ${top - rect.top * scale}px) scale(${scale})`, 'transform-origin': '0 0', background: 'none' });
			}
		}
	}

	private layoutFloatingContent(source: HTMLElement, content: HTMLElement, isNotebook: boolean, sourceRect: IRect): void {
		const rect = content.getBoundingClientRect();
		const region = this.regions.find(({ from }) => isInside(rect.left + rect.width / 2 - sourceRect.left, rect.top + rect.height / 2 - sourceRect.top, from));
		if (!region || !rect.width || !rect.height) {
			this.scaled.delete(source);
			return;
		}

		const page = isNotebook ? undefined : this.findFitted(rect.left + rect.width / 2, rect.top + rect.height / 2);
		const bounds = page ? this.mapToFitted(rect, page) : this.mapToRegion(rect, region);
		// cells and their results only fit together with the layout of the source
		const scale = page ? page.scale : isNotebook ? bounds.width / rect.width * this.zoom : this.webviewScale(region);
		this.setGeometry(source, {
			position: 'absolute', left: `${bounds.left}px`, top: `${bounds.top}px`, right: 'auto', bottom: 'auto', width: `${bounds.width / scale}px`, height: `${bounds.height / scale}px`,
			transform: `scale(${scale})`, 'transform-origin': '0 0', 'clip-path': page ? clipTo(bounds, page.visible, scale) : 'none', overflow: 'hidden'
		});
		const shiftX = isNotebook ? this.followHorizontally(content, rect, bounds.width / scale, this.scaled.get(source)?.shiftX ?? 0) : 0;
		if (content !== source) {
			this.setGeometry(content, { position: 'absolute', left: `${-shiftX}px`, top: '0', width: isNotebook ? `${rect.width}px` : '100%', height: '100%', overflow: 'hidden' });
		}

		// eslint-disable-next-line no-restricted-syntax
		const list = isNotebook ? content.querySelector<HTMLElement>('.cell-list-container') ?? undefined : undefined;
		let shift = 0;
		if (list) {
			const listRect = list.getBoundingClientRect();
			const visible = bounds.height / scale - (listRect.top - rect.top);
			shift = this.followNotebook(content, listRect, visible, this.scaled.get(source)?.shift ?? 0);
			this.setGeometry(list, { transform: `translateY(${-shift}px)`, 'clip-path': `inset(${shift}px 0 0 0)` });
		}
		this.scaled.set(source, { content, scale, list, shift, shiftX });
	}

	/** Pages that do not fit are moved with the pointer. */
	private getAnchor(content: Element, rect: IRect, defaultY = 0): { x: number; y: number } {
		let anchor = this.anchors.get(content);
		if (!anchor || isInside(this.lastPointer.x, this.lastPointer.y, rect)) {
			anchor = isInside(this.lastPointer.x, this.lastPointer.y, rect)
				? { x: (this.lastPointer.x - rect.left) / rect.width, y: (this.lastPointer.y - rect.top) / rect.height }
				: { x: 0, y: defaultY };
			this.anchors.set(content, anchor);
		}
		return anchor;
	}

	private findFitted(clientX: number, clientY: number): IFittedContent | undefined {
		return this.fitted.find(({ source }) => isInside(clientX, clientY, source.getBoundingClientRect()));
	}

	private mapToFitted(rect: IRect, { source, left, top, scale }: IFittedContent): IRect {
		const from = source.getBoundingClientRect();
		return { left: left + (rect.left - from.left) * scale, top: top + (rect.top - from.top) * scale, width: rect.width * scale, height: rect.height * scale };
	}

	private webviewScale(region: IRegion): number {
		if (!region.source.classList.contains('editor-group-container')) {
			return this.scale;
		}
		return this.configurationService.getValue<number>(PresentationSettingId.EditorFontSize) * this.zoom / EDITOR_FONT_DEFAULTS.fontSize;
	}

	private getActiveCell(notebook: HTMLElement): { node: Element; cursor: { left: number; top: number; height: number } } | undefined {
		const active = mainWindow.document.activeElement;
		const node = active && notebook.contains(active) ? active.closest('.monaco-editor') : null;
		const editor = node ? this.findEditor(node) : undefined;
		const position = editor?.getPosition();
		const cursor = position && editor?.getScrolledVisiblePosition(position);
		return node && cursor ? { node, cursor } : undefined;
	}

	private followHorizontally(notebook: HTMLElement, rect: IRect, visible: number, current: number): number {
		const largest = rect.width - visible;
		if (largest <= 1) {
			return 0;
		}
		this.isPannable = true;
		const cell = this.getActiveCell(notebook);
		if (!cell) {
			return this.getAnchor(notebook, rect).x * largest;
		}
		const left = cell.node.getBoundingClientRect().left + cell.cursor.left - rect.left;
		const margin = visible / 6;
		const next = left < visible - margin ? 0 : left < current + margin ? left - margin : left > current + visible - margin ? left + margin - visible : current;
		return Math.max(0, Math.min(largest, next));
	}

	/** The presentation can show less of a notebook. Keeps the active cell visible. */
	private followNotebook(notebook: HTMLElement, list: IRect, visible: number, current: number): number {
		const largest = Math.max(0, list.height - visible);
		if (!largest) {
			return 0;
		}
		const cell = this.getActiveCell(notebook);
		const cursor = cell?.cursor;
		// eslint-disable-next-line no-restricted-syntax
		const row = notebook.querySelector('.cell-list-container .monaco-list-row.focused')?.getBoundingClientRect();
		const top = cell && cursor ? cell.node.getBoundingClientRect().top + cursor.top - list.top : row ? row.top - list.top : -1;
		const height = cursor ? cursor.height : Math.min(row?.height ?? 0, visible / 2);
		if (top < 0 || top > list.height) {
			// scrolled away from the active cell
			return Math.min(largest, Math.max(0, (this.lastPointer.y - list.top) / list.height * largest));
		}
		const margin = Math.min(40, visible / 6);
		const next = top < current + margin ? top - margin : top + height > current + visible - margin ? top + height + margin - visible : current;
		return Math.max(0, Math.min(largest, next));
	}

	private layoutMirrors(): void {
		for (const [source] of this.webviews) {
			if (!source.isConnected) {
				this.webviews.deleteAndDispose(source);
				this.projector.forget(source);
			}
		}
		for (const [source] of this.placeholders) {
			if (!source.isConnected) {
				this.placeholders.delete(source);
				this.mirrors.deleteAndDispose(source);
				this.projector.forget(source);
			}
		}

		for (const [source, placeholder] of this.placeholders) {
			const bounds = this.computeMirrorBounds(source, placeholder);
			let mirror = this.mirrors.get(source);
			if (!bounds) {
				if (mirror) {
					mirror.container.style.display = 'none';
				}
				continue;
			}
			if (!mirror) {
				mirror = this.createMirror(source, bounds.scale !== undefined);
				if (!mirror) {
					continue;
				}
				this.mirrors.set(source, mirror);
			}
			if (bounds.scale !== undefined) {
				this.layoutInPlace(mirror, placeholder, bounds, bounds.scale);
				continue;
			}
			const { style } = mirror.container;
			style.display = '';
			style.left = `${bounds.left}px`;
			style.top = `${bounds.top}px`;
			style.width = `${bounds.width}px`;
			style.height = `${bounds.height}px`;
			style.zIndex = bounds.isPopup ? '2600' : '';
			style.clipPath = bounds.clip ?? '';
			mirror.layout(bounds.width, bounds.height);
		}
	}

	private computeMirrorBounds(source: Element, placeholder: HTMLElement): (IRect & { isPopup: boolean; clip?: string; scale?: number }) | undefined {
		const rect = getMirroredArea(source).getBoundingClientRect();
		if (rect.width < 2 || rect.height < 2 || !placeholder.isConnected || (source as HTMLElement).checkVisibility?.({ visibilityProperty: true }) === false) {
			return undefined;
		}
		for (const [, { content, scale }] of this.scaled) {
			if (content.contains(source)) {
				const { left, top } = placeholder.getBoundingClientRect();
				return { left, top, width: rect.width, height: rect.height, isPopup: false, scale };
			}
		}
		const page = this.fitted.find(f => f.source.contains(source));
		if (page) {
			const { left, top } = placeholder.getBoundingClientRect();
			return { left, top, width: rect.width, height: rect.height, isPopup: false, scale: page.scale };
		}
		const host = source.parentElement?.closest('.monaco-editor');
		const hostMirror = host && this.mirrors.get(host);
		if (hostMirror) {
			// editors in a widget of another editor, such as a peek view, belong to that widget
			const target = zoomedRect(placeholder);
			const clip = hostMirror.container.getBoundingClientRect();
			return target.width && target.height ? {
				left: target.left, top: target.top, width: target.width, height: target.height, isPopup: false,
				clip: `inset(${Math.max(0, clip.top - target.top)}px ${Math.max(0, target.left + target.width - clip.right)}px ${Math.max(0, target.top + target.height - clip.bottom)}px ${Math.max(0, clip.left - target.left)}px)`
			} : undefined;
		}
		const region = this.regions.find(r => r.source.contains(source));
		if (!region) {
			const target = placeholder.getBoundingClientRect();
			return target.width ? { left: target.left, top: target.top, width: rect.width * this.scale, height: rect.height * this.scale, isPopup: true } : undefined;
		}
		return { ...this.mapToRegion(rect, region), isPopup: false };
	}

	/** Where the content of an editor, terminal or web view is placed. */
	private mapToRegion(rect: IRect, { from, to, header }: IRegion): IRect {
		const sourceRect = this.source.getBoundingClientRect();
		const left = rect.left - sourceRect.left - from.left;
		const top = rect.top - sourceRect.top - from.top;
		const scaleX = to.width / from.width;
		const scaleY = (to.height - header * this.scale) / Math.max(1, from.height - header);
		const mapY = (value: number) => value <= header ? value * this.scale : header * this.scale + (value - header) * scaleY;

		// small bars next to an editor, such as breadcrumbs, keep their size
		const gapTop = top - header;
		const gapBottom = from.height - top - rect.height;
		const targetTop = gapTop >= 0 && gapTop < 60 ? (header + gapTop) * this.scale : mapY(top);
		const targetBottom = gapBottom >= 0 && gapBottom < 60 ? to.height - gapBottom * this.scale : mapY(top + rect.height);
		return {
			left: to.left + left * scaleX,
			top: to.top + targetTop,
			width: rect.width * scaleX,
			height: Math.max(0, targetBottom - targetTop)
		};
	}

	/** Editors of a notebook stay between the other elements of a cell and are scaled with them. */
	private layoutInPlace(mirror: IMirror, placeholder: HTMLElement, { left, top, width, height }: IRect, scale: number): void {
		const { container, overflow } = mirror;
		if (container.parentElement !== placeholder) {
			placeholder.append(container);
		}
		// other elements of the cell follow the size of the editor
		placeholder.style.position = 'relative';
		placeholder.style.width = `${width}px`;
		placeholder.style.height = `${height}px`;
		container.style.display = '';
		mirror.layout(width, height);
		if (overflow) {
			// widgets use the unscaled distance to the editor
			overflow.style.transform = `translate(${left * (1 - scale)}px, ${top * (1 - scale)}px) scale(${scale})`;
		}
	}

	private createMirror(source: Element, inPlace: boolean): IMirror | undefined {
		const container = $('div.presentation-mirror');
		const editor = this.findEditor(source);
		if (editor) {
			if (!this.enabled(PresentationSettingId.SyncEditor)) {
				return undefined;
			}
			let overflow: HTMLElement | undefined;
			if (inPlace) {
				this.placeholders.get(source)?.append(container);
				overflow = $('div.monaco-editor.presentation-overflow-widgets');
				overflow.style.transformOrigin = '0 0';
				this.overlays.append(overflow);
			} else {
				this.overlays.append(container);
			}
			const mirror = this.instantiationService.createInstance(EditorMirror, this.theme, editor, container, overflow ?? this.overflowWidgets, this.projector, inPlace);
			// disposed together with the emitter of the mirror
			mirror.onDidMoveWidgets(() => this.scheduleLayout());
			return withContainer(mirror, container, overflow);
		}
		const terminal = this.findTerminal(source);
		if (terminal?.xterm && this.enabled(PresentationSettingId.SyncTerminal)) {
			container.classList.add('terminal');
			this.overlays.append(container);
			const mirror = this.instantiationService.createInstance(TerminalMirror, this.theme, terminal, terminal.xterm.raw, container);
			return withContainer(mirror, container);
		}
		return undefined;
	}

	//#endregion

	//#region Pointer

	/** Maps a point of the main window to the presentation. */
	private mapPoint(clientX: number, clientY: number): { left: number; top: number } {
		const sourceRect = this.source.getBoundingClientRect();
		const x = clientX - sourceRect.left;
		const y = clientY - sourceRect.top;
		const region = this.regions.find(({ from }) => isInside(x, y, from));
		if (!region) {
			return { left: x * this.targetWindow.innerWidth / sourceRect.width, top: y * this.targetWindow.innerHeight / sourceRect.height };
		}

		const page = this.findFitted(clientX, clientY);
		if (page) {
			return this.mapToFitted({ left: clientX, top: clientY, width: 0, height: 0 }, page);
		}

		for (const [source, mirror] of this.mirrors) {
			const rect = getMirroredArea(source).getBoundingClientRect();
			if (region.source.contains(source) && clientX >= rect.left && clientX < rect.right && clientY >= rect.top && clientY < rect.bottom) {
				const bounds = mirror.container.getBoundingClientRect();
				const point = (mirror as IMirror & { mapPoint?: EditorMirror['mapPoint'] }).mapPoint?.(clientX, clientY)
					?? { left: (clientX - rect.left) * bounds.width / rect.width, top: (clientY - rect.top) * bounds.height / rect.height };
				return { left: bounds.left + point.left, top: bounds.top + point.top };
			}
		}

		const scrollTop = (this.projector.getTarget(region.source) as HTMLElement | undefined)?.scrollTop ?? 0;
		return {
			left: region.to.left + (x - region.from.left) * this.scale,
			top: region.to.top + (y - region.from.top - scrollTop) * this.scale
		};
	}

	private lastPointer = { x: -1, y: -1 };

	private updatePointer(e: PointerEvent): void {
		this.lastPointer = { x: e.clientX, y: e.clientY };
		if (this.isPannable) {
			this.scheduleLayout();
		}
		if (this.frozen) {
			return;
		}
		if (!this.enabled(PresentationSettingId.SyncPointer)) {
			this.pointer.classList.remove('visible');
			return;
		}
		const popup = e.composedPath().find(n => (n as Node).parentNode === this.source && !(n as Element).classList.contains('monaco-grid-view')) as HTMLElement | undefined;
		const target = popup && this.projector.getTarget(popup) as HTMLElement | undefined;
		const scaled = popup && this.scaled.get(popup);
		let point: { left: number; top: number };
		if (scaled && target) {
			const from = scaled.content.getBoundingClientRect();
			const to = target.getBoundingClientRect();
			const shift = scaled.list && e.clientY >= scaled.list.getBoundingClientRect().top ? scaled.shift : 0;
			point = { left: to.left + (e.clientX - from.left - scaled.shiftX) * scaled.scale, top: to.top + (e.clientY - from.top - shift) * scaled.scale };
		} else if (popup && target && popup.getBoundingClientRect().width) {
			const from = popup.getBoundingClientRect();
			const to = target.getBoundingClientRect();
			point = { left: to.left + (e.clientX - from.left) * this.scale, top: to.top + (e.clientY - from.top) * this.scale };
		} else {
			point = this.mapPoint(e.clientX, e.clientY);
		}
		this.pointer.classList.add('visible');
		this.pointer.style.transform = `translate(${point.left}px, ${point.top}px)`;
	}

	//#endregion

	/**
	 * Keeps the last view on screen. A copy without any connection replaces the live elements,
	 * because editors share the document with the teacher and would show new changes.
	 */
	freeze(): void {
		if (this.frozen) {
			return;
		}
		this.frozen = true;
		this.frame.clear();
		this.projector.pause();

		const copy = this.root.cloneNode(true) as HTMLElement;
		copyCanvases(this.root, copy);
		copyShadowRoots(this.root, copy);
		// the command that pauses is often started from there
		// eslint-disable-next-line no-restricted-syntax
		for (const widget of copy.querySelectorAll<HTMLElement>('.quick-input-widget')) {
			widget.style.setProperty('display', 'none', 'important');
		}
		// eslint-disable-next-line no-restricted-syntax
		const frames = Array.from(this.root.querySelectorAll('iframe'));
		// eslint-disable-next-line no-restricted-syntax
		copy.querySelectorAll('iframe').forEach((frame, i) => {
			for (const [, webview] of this.webviews) {
				if (webview.element === frames[i]) {
					webview.copyTo(frame);
				}
			}
		});
		this.root.replaceWith(copy);
		this._register(toDisposable(() => copy.remove()));

		for (const [, mirror] of this.mirrors) {
			mirror.freeze();
		}
		this.mirrors.clearAndDisposeAll();
		this.webviews.clearAndDisposeAll();
	}
}

/** The element of a terminal is only as large as its rows, which depend on the presentation. */
function getMirroredArea(source: Element): Element {
	return source.closest('.terminal-wrapper') ?? source;
}

function withContainer(mirror: EditorMirror | TerminalMirror, container: HTMLElement, overflow?: HTMLElement): IMirror {
	const dispose = mirror.dispose.bind(mirror);
	mirror.dispose = () => {
		dispose();
		container.remove();
		overflow?.remove();
	};
	return Object.assign(mirror, { overflow });
}

/** Heuristic for dialogs and notifications about signing in. */
export function isAuthenticationText(text: string): boolean {
	return /\b(sign(ing)? in|log ?in|password|passphrase|credentials?|access token|device code|authenticat\w*|authoriz\w*|iniciar sesi[oó]n|contrase[ñn]a|credencial(es)?|autentica\w*)\b/i.test(text);
}

/** Coordinates of an element are relative to the CSS zoom that `EditorMirror` applies to widgets. */
function zoomedRect(element: Element): IRect {
	let zoom = 1;
	for (let scaler = element.closest<HTMLElement>('.presentation-scaled'); scaler; scaler = scaler.parentElement?.closest<HTMLElement>('.presentation-scaled') ?? null) {
		zoom *= Number(scaler.style.getPropertyValue('zoom')) || 1;
	}
	const { left, top, width, height } = element.getBoundingClientRect();
	return { left: left * zoom, top: top * zoom, width: width * zoom, height: height * zoom };
}

/** Hides what is outside of the visible part. Values are relative to the element before it is scaled. */
function clipTo(bounds: IRect, visible: IRect, scale: number): string {
	const top = Math.max(0, visible.top - bounds.top) / scale;
	const left = Math.max(0, visible.left - bounds.left) / scale;
	const right = Math.max(0, bounds.left + bounds.width - visible.left - visible.width) / scale;
	const bottom = Math.max(0, bounds.top + bounds.height - visible.top - visible.height) / scale;
	return `inset(${top}px ${right}px ${bottom}px ${left}px)`;
}

function isInside(x: number, y: number, rect: IRect): boolean {
	return x >= rect.left && x < rect.left + rect.width && y >= rect.top && y < rect.top + rect.height;
}

function relativeRect(element: Element, to: IRect): IRect {
	const { left, top, width, height } = element.getBoundingClientRect();
	return { left: left - to.left, top: top - to.top, width, height };
}

function union(rects: readonly (IRect | undefined)[]): IRect | undefined {
	let result: IRect | undefined;
	for (const rect of rects) {
		if (!rect) {
			continue;
		}
		if (!result) {
			result = rect;
			continue;
		}
		const left = Math.min(result.left, rect.left);
		const top = Math.min(result.top, rect.top);
		result = {
			left, top,
			width: Math.max(result.left + result.width, rect.left + rect.width) - left,
			height: Math.max(result.top + result.height, rect.top + rect.height) - top
		};
	}
	return result;
}
