/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, getWindow, scheduleAtNextAnimationFrame } from '../../../../base/browser/dom.js';
import { RunOnceScheduler } from '../../../../base/common/async.js';
import { Emitter } from '../../../../base/common/event.js';
import { Disposable, DisposableStore, IDisposable, MutableDisposable } from '../../../../base/common/lifecycle.js';
import { ContentWidgetPositionPreference, IActiveCodeEditor, IContentWidget, IOverlayWidget, IOverlayWidgetPosition, IViewZone } from '../../../../editor/browser/editorBrowser.js';
import { IEditorConstructionOptions } from '../../../../editor/browser/config/editorConfiguration.js';
import { ICodeEditorService } from '../../../../editor/browser/services/codeEditorService.js';
import { CodeEditorWidget } from '../../../../editor/browser/widget/codeEditor/codeEditorWidget.js';
import { EditorExtensionsRegistry } from '../../../../editor/browser/editorExtensions.js';
import { EditorOption } from '../../../../editor/common/config/editorOptions.js';
import { EditorZoom } from '../../../../editor/common/config/editorZoom.js';
import { Range } from '../../../../editor/common/core/range.js';
import { ScrollType } from '../../../../editor/common/editorCommon.js';
import { IModelDeltaDecoration, TrackedRangeStickiness } from '../../../../editor/common/model.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { ServiceCollection } from '../../../../platform/instantiation/common/serviceCollection.js';
import { IThemeService } from '../../../../platform/theme/common/themeService.js';
import { getPresentationZoom, PresentationSettingId } from '../common/presentation.js';
import { DomProjector } from './domProjector.js';
import { PresentationTheme } from './presentationTheme.js';

const STICKY_SCROLL_CONTRIBUTION = 'store.contrib.stickyScrollController';
const STICKY_SCROLL_WIDGET = 'editor.contrib.stickyScrollWidget';
const MIRROR_WIDGET_PREFIX = 'presentation.';

/** Extra scrolling needed to keep a line of the given height inside of a viewport. */
export function revealDelta(top: number, lineHeight: number, viewportHeight: number): number {
	const margin = Math.min(lineHeight, Math.max(0, (viewportHeight - lineHeight) / 2));
	if (top < 0) {
		return top - margin;
	}
	const overflow = top + lineHeight + margin - viewportHeight;
	return overflow > 0 ? overflow : 0;
}

/**
 * An editor of the presentation. It is an original code editor that shows the text model of
 * the source editor, so text, undo, diagnostics and unsaved changes are never copied.
 */
export class EditorMirror extends Disposable {

	private readonly editor: CodeEditorWidget;
	private readonly sourceOwnerId: number;
	private readonly modelListeners = this._register(new MutableDisposable<DisposableStore>());
	private readonly scheduled = this._register(new MutableDisposable<IDisposable>());
	private readonly scheduledScroll = this._register(new MutableDisposable<IDisposable>());
	private readonly scheduledCursor = this._register(new RunOnceScheduler(() => this.syncCursor(), 0));
	private readonly mirroredContentWidgets = new Map<IContentWidget, { widget: IContentWidget; element: HTMLElement }>();
	private readonly mirroredOverlayWidgets = new Map<IOverlayWidget, { widget: IOverlayWidget; element: HTMLElement }>();
	private readonly cursors;
	private decorationIds: string[] = [];
	private zoneIds: string[] = [];
	private dirty = { decorations: true, zones: true, widgets: true };
	private updating = false;
	private frozen = false;

	private readonly _onDidMoveWidgets = this._register(new Emitter<void>());
	/** Editors in widgets have to be placed again. */
	readonly onDidMoveWidgets = this._onDidMoveWidgets.event;

	constructor(
		private readonly theme: PresentationTheme,
		readonly source: CodeEditorWidget,
		readonly container: HTMLElement,
		overflowWidgetsDomNode: HTMLElement,
		private readonly projector: DomProjector,
		/** Uses the size of the source, because the surrounding elements are scaled. */
		private readonly keepFontSize: boolean,
		@IInstantiationService instantiationService: IInstantiationService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@ICodeEditorService private readonly codeEditorService: ICodeEditorService,
	) {
		super();

		this.sourceOwnerId = Number(source.getId().substring(source.getId().lastIndexOf(':') + 1));

		const scoped = this._register(instantiationService.createChild(new ServiceCollection(
			[IThemeService, theme],
			[ICodeEditorService, createUnlistedEditorService(codeEditorService)],
		)));
		this.editor = this._register(scoped.createInstance(CodeEditorWidget, container, {
			...this.computeOptions(),
			overflowWidgetsDomNode,
		}, {
			// the audience does not interact, the results of contributions are mirrored instead
			contributions: EditorExtensionsRegistry.getEditorContributions().filter(c => c.id === STICKY_SCROLL_CONTRIBUTION),
			createViewTokens: model => theme.createTokens(model),
		}));
		this.cursors = this.editor.createDecorationsCollection();

		this._register(source.onDidChangeModel(() => this.attachModel()));
		this._register(source.onDidChangeConfiguration(() => this.updateOptions()));
		this._register(configurationService.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration(PresentationSettingId.EditorFontSize) || e.affectsConfiguration(PresentationSettingId.Zoom)) {
				this.updateOptions();
				this.updateAll();
			} else if (e.affectsConfiguration(PresentationSettingId.CursorStyle) || e.affectsConfiguration(PresentationSettingId.SyncCursor)) {
				this.syncCursor();
			}
		}));
		this._register(source.onDidScrollChange(() => this.scheduleScroll()));
		this._register(source.onDidChangeCursorSelection(() => { this.syncCursor(); this.scheduleScroll(); }));
		this._register(EditorZoom.onDidChangeZoomLevel(() => this.updateOptions()));
		this._register(source.onDidFocusEditorText(() => this.syncCursor()));
		this._register(source.onDidBlurEditorText(() => this.scheduledCursor.schedule()));
		this._register(source.onDidChangeHiddenAreas(() => { this.syncHiddenAreas(); this.scheduleScroll(); }));
		this._register(source.onDidChangeViewZones(() => this.invalidate('zones')));
		this._register(source.onDidChangeWidgets(() => this.invalidate('widgets')));
		this._register(this.editor.onDidScrollChange(() => {
			this.updateVisibleRanges();
			if (this.mirroredOverlayWidgets.size) {
				for (const { widget } of this.mirroredOverlayWidgets.values()) {
					this.editor.layoutOverlayWidget(widget);
				}
				this._onDidMoveWidgets.fire();
			}
		}));
		this._register(this.editor.onDidLayoutChange(() => {
			this.updateVisibleRanges();
			if (this.mirroredOverlayWidgets.size) {
				this.invalidate('zones');
			}
		}));

		this.attachModel();
	}

	private attachModel(): void {
		const model = this.source.getModel();
		this.decorationIds = [];
		this.zoneIds = [];
		this.editor.setModel(model);

		const listeners = new DisposableStore();
		this.modelListeners.value = listeners;
		if (model) {
			listeners.add(model.onDidChangeDecorations(() => {
				if (!this.updating) {
					this.invalidate('decorations');
				}
			}));
			this.updateAll();
		}
	}

	resynchronize(): void {
		if (!this.frozen) {
			this.updateOptions();
			this.updateAll();
		}
	}

	private updateAll(): void {
		if (!this.editor.hasModel() || !this.source.hasModel()) {
			return;
		}
		this.syncHiddenAreas();
		this.dirty = { decorations: true, zones: true, widgets: true };
		this.flush();
		this.syncCursor();
		this.syncScroll();
		this.updateVisibleRanges();
	}

	layout(width: number, height: number): void {
		const current = this.editor.getLayoutInfo();
		if (current.width !== Math.floor(width) || current.height !== Math.floor(height)) {
			this.editor.layout({ width: Math.floor(width), height: Math.floor(height) });
			this.syncScroll();
		}
	}

	/** Stops following the source. The text model is shared, so it has to be released. */
	freeze(): void {
		this.frozen = true;
		this.scheduled.clear();
		this.scheduledScroll.clear();
		this.modelListeners.clear();
	}

	//#region Options

	private get fontRatio(): number {
		return this.editor.getOption(EditorOption.fontInfo).fontSize / this.source.getOption(EditorOption.fontInfo).fontSize;
	}

	private computeOptions(): IEditorConstructionOptions {
		const raw = this.source.getRawOptions();
		// the zoom of editor fonts is global, but belongs to the presenter
		const editorZoom = 1 + EditorZoom.getZoomLevel() * 0.1;
		const fontSize = this.keepFontSize ? this.source.getOption(EditorOption.fontSize)
			: Math.round(this.configurationService.getValue<number>(PresentationSettingId.EditorFontSize) * getPresentationZoom(this.configurationService)) / editorZoom;
		const ratio = fontSize / this.source.getOption(EditorOption.fontSize);
		return {
			...raw,
			fontSize,
			// values below 8 are a factor of the font size, 0 is automatic
			lineHeight: raw.lineHeight && raw.lineHeight >= 8 ? Math.round(raw.lineHeight * ratio) : raw.lineHeight,
			letterSpacing: raw.letterSpacing ? raw.letterSpacing * ratio : raw.letterSpacing,
			readOnly: true,
			domReadOnly: true,
			automaticLayout: false,
			fixedOverflowWidgets: true,
			contextmenu: false,
			dragAndDrop: false,
			smoothScrolling: false,
			// this editor never has the focus
			renderLineHighlightOnlyWhenFocus: false,
			renderLineHighlight: this.computeLineHighlight(raw),
			scrollbar: { ...raw.scrollbar, handleMouseWheel: false },
			hover: { enabled: 'off' },
			ariaLabel: undefined,
		};
	}

	private computeLineHighlight(raw = this.source.getRawOptions()): IEditorConstructionOptions['renderLineHighlight'] {
		return raw.renderLineHighlightOnlyWhenFocus && !this.source.hasTextFocus() ? 'none' : raw.renderLineHighlight;
	}

	private updateOptions(): void {
		if (!this.frozen) {
			this.editor.updateOptions(this.computeOptions());
			this.invalidate('widgets');
			this.scheduleScroll();
		}
	}

	//#endregion

	//#region State

	private syncHiddenAreas(): void {
		const hidden = this.source._getViewModel()?.getHiddenAreas();
		if (hidden && !this.frozen && this.editor.hasModel()) {
			this.editor.setHiddenAreas(hidden, 'presentation');
		}
	}

	private syncCursor(): void {
		const selections = this.source.getSelections();
		if (this.frozen || !selections || !this.editor.hasModel()) {
			return;
		}
		if (!this.configurationService.getValue<boolean>(PresentationSettingId.SyncCursor)) {
			this.cursors.clear();
			return;
		}
		this.editor.setSelections(selections, 'presentation');
		this.editor.updateOptions({ renderLineHighlight: this.computeLineHighlight() });
		// a notebook has many editors, and none of them is active while cells are selected
		if (!this.source.hasTextFocus() && (this.keepFontSize || this.codeEditorService.getActiveCodeEditor() !== this.source)) {
			this.cursors.clear();
			return;
		}

		const highlighted = this.configurationService.getValue<string>(PresentationSettingId.CursorStyle) === 'highlighted';
		this.updating = true;
		try {
			this.cursors.set(selections.map((selection): IModelDeltaDecoration => ({
				range: Range.fromPositions(selection.getPosition()),
				options: {
					description: 'presentation-cursor',
					beforeContentClassName: `presentation-cursor${highlighted ? ' highlighted' : ''}`,
					stickiness: TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
				}
			})));
		} finally {
			this.updating = false;
		}
	}

	/**
	 * Positions are only known after rendering. Runs behind the source in the same frame, so
	 * that the editor of the teacher is never forced to render more often.
	 */
	private scheduleScroll(): void {
		if (!this.scheduledScroll.value && !this.frozen) {
			this.scheduledScroll.value = scheduleAtNextAnimationFrame(getWindow(this.source.getContainerDomNode()), () => {
				this.scheduledScroll.clear();
				this.syncScroll();
			}, -50);
		}
	}

	private syncScroll(): void {
		const { source, editor } = this;
		if (this.frozen || !source.hasModel() || !editor.hasModel()) {
			return;
		}

		const first = source.getVisibleRanges().at(0);
		if (!first) {
			return;
		}
		const sourceLineHeight = source.getOption(EditorOption.lineHeight);
		const lineHeight = editor.getOption(EditorOption.lineHeight);
		const line = first.startLineNumber;
		const offset = (source.getScrollTop() - source.getTopForPosition(line, first.startColumn)) / sourceLineHeight;
		let scrollTop = editor.getTopForPosition(line, first.startColumn) + offset * lineHeight;
		let scrollLeft = source.getScrollLeft() * this.fontRatio;

		// a larger font shows fewer lines: what the teacher works on must not get lost
		const position = source.getPosition();
		const visibleInSource = position && source.getScrolledVisiblePosition(position);
		const sourceLayout = source.getLayoutInfo();
		if (visibleInSource && visibleInSource.top >= 0 && visibleInSource.top < sourceLayout.height) {
			const layout = editor.getLayoutInfo();
			const top = editor.getTopForPosition(position.lineNumber, position.column) - scrollTop;
			scrollTop += revealDelta(top, lineHeight, layout.height - layout.horizontalScrollbarHeight);

			const left = editor.getOffsetForColumn(position.lineNumber, position.column);
			if (left >= 0 && visibleInSource.left >= sourceLayout.contentLeft && visibleInSource.left <= sourceLayout.width) {
				const charWidth = editor.getOption(EditorOption.fontInfo).typicalHalfwidthCharacterWidth;
				scrollLeft += revealDelta(left - scrollLeft, charWidth * 4, layout.contentWidth - layout.verticalScrollbarWidth);
			}
		}
		editor.setScrollPosition({ scrollTop: Math.max(0, scrollTop), scrollLeft: Math.max(0, scrollLeft) }, ScrollType.Immediate);
	}

	private updateVisibleRanges(): void {
		const model = this.editor.getModel();
		if (model) {
			this.theme.setVisibleRanges(model, this.editor.getVisibleRangesPlusViewportAboveBelow());
		}
	}

	//#endregion

	//#region Decorations, view zones and widgets

	private invalidate(what: keyof typeof this.dirty): void {
		this.dirty[what] = true;
		if (!this.scheduled.value && !this.frozen) {
			this.scheduled.value = scheduleAtNextAnimationFrame(getWindow(this.source.getContainerDomNode()), () => {
				this.scheduled.clear();
				this.flush();
			}, 100);
		}
	}

	private flush(): void {
		if (this.frozen || !this.editor.hasModel() || !this.source.hasModel() || this.editor.getModel() !== this.source.getModel()) {
			return;
		}
		const dirty = this.dirty;
		this.dirty = { decorations: false, zones: false, widgets: false };
		if (dirty.decorations) {
			this.syncDecorations(this.editor);
		}
		if (dirty.zones) {
			this.syncViewZones();
			this.syncScroll();
		}
		if (dirty.widgets || dirty.zones) {
			this.syncWidgets();
			this._onDidMoveWidgets.fire();
		}
	}

	/** Search results, folding, breakpoints, diffs and others only exist for one editor. */
	private syncDecorations(editor: IActiveCodeEditor): void {
		const model = editor.getModel();
		const decorations = model.getAllDecorations(this.sourceOwnerId).filter(d => d.ownerId === this.sourceOwnerId);
		this.updating = true;
		try {
			editor.changeDecorations(accessor => {
				this.decorationIds = accessor.deltaDecorations(this.decorationIds, decorations.map(({ range, options }) => ({ range, options })));
			});
		} finally {
			this.updating = false;
		}
	}

	private syncViewZones(): void {
		const sourceLineHeight = this.source.getOption(EditorOption.lineHeight);
		const ratio = this.editor.getOption(EditorOption.lineHeight) / sourceLineHeight;
		const widgetRatios = new Map<IViewZone, number>();
		for (const widget of this.source.getOverlayWidgets()) {
			const zone = this.findZone(widget.getDomNode());
			if (zone) {
				widgetRatios.set(zone, this.widgetRatio(widget.getDomNode()));
			}
		}
		this.editor.changeViewZones(accessor => {
			this.zoneIds.forEach(id => accessor.removeZone(id));
			this.zoneIds = this.source.getViewZones().map(zone => {
				this.projector.forget(zone.domNode);
				const domNode = $('div.presentation-zone');
				domNode.appendChild(this.scaled(zone.domNode));
				return accessor.addZone({
					afterLineNumber: zone.afterLineNumber,
					afterColumn: zone.afterColumn,
					afterColumnAffinity: zone.afterColumnAffinity,
					showInHiddenAreas: zone.showInHiddenAreas,
					ordinal: zone.ordinal,
					...this.zoneHeight(zone, ratio, sourceLineHeight, widgetRatios.get(zone)),
					domNode,
				});
			});
		});
	}

	private zoneHeight(zone: IViewZone, ratio: number, sourceLineHeight: number, widgetRatio: number | undefined): Pick<IViewZone, 'heightInLines' | 'heightInPx'> {
		if (widgetRatio !== undefined) {
			return { heightInPx: (zone.heightInPx ?? (zone.heightInLines ?? 1) * sourceLineHeight) * widgetRatio };
		}
		return { heightInLines: zone.heightInLines, heightInPx: typeof zone.heightInPx === 'number' ? zone.heightInPx * ratio : undefined };
	}

	/** Widgets that are as wide as the editor must not become wider than the presentation. */
	private widgetRatio(sourceNode: HTMLElement): number {
		const { width } = sourceNode.getBoundingClientRect();
		if (!width || !this.findZone(sourceNode)) {
			return this.fontRatio;
		}
		const layout = this.editor.getLayoutInfo();
		return Math.min(this.fontRatio, (layout.width - layout.minimap.minimapWidth - layout.verticalScrollbarWidth) / width);
	}

	private scaled(source: HTMLElement): HTMLElement {
		const scaler = $('div.presentation-scaled');
		scaler.style.setProperty('zoom', String(this.fontRatio));
		scaler.appendChild(this.projector.project(source));
		return scaler;
	}

	private syncWidgets(): void {
		const contentWidgets = new Set(this.source.getContentWidgets());
		for (const [source, { widget }] of this.mirroredContentWidgets) {
			if (!contentWidgets.has(source)) {
				this.editor.removeContentWidget(widget);
				this.mirroredContentWidgets.delete(source);
				this.projector.forget(source.getDomNode());
			}
		}
		for (const source of contentWidgets) {
			let mirrored = this.mirroredContentWidgets.get(source);
			if (!mirrored) {
				mirrored = this.createContentWidget(source);
				this.mirroredContentWidgets.set(source, mirrored);
				this.editor.addContentWidget(mirrored.widget);
			}
			mirrored.element.style.setProperty('zoom', String(this.fontRatio));
			this.editor.layoutContentWidget(mirrored.widget);
		}

		const overlayWidgets = new Set(this.source.getOverlayWidgets().filter(w => w.getId() !== STICKY_SCROLL_WIDGET));
		for (const [source, { widget }] of this.mirroredOverlayWidgets) {
			if (!overlayWidgets.has(source)) {
				this.editor.removeOverlayWidget(widget);
				this.mirroredOverlayWidgets.delete(source);
				this.projector.forget(source.getDomNode());
			}
		}
		for (const source of overlayWidgets) {
			let mirrored = this.mirroredOverlayWidgets.get(source);
			if (!mirrored) {
				mirrored = this.createOverlayWidget(source);
				this.mirroredOverlayWidgets.set(source, mirrored);
				this.editor.addOverlayWidget(mirrored.widget);
			}
			mirrored.element.style.setProperty('zoom', String(this.widgetRatio(source.getDomNode())));
			this.editor.layoutOverlayWidget(mirrored.widget);
		}
	}

	private createContentWidget(source: IContentWidget) {
		const domNode = $('div.presentation-content-widget');
		const element = this.scaled(source.getDomNode());
		domNode.appendChild(element);
		const widget: IContentWidget = {
			allowEditorOverflow: source.allowEditorOverflow,
			suppressMouseDown: true,
			getId: () => MIRROR_WIDGET_PREFIX + source.getId(),
			getDomNode: () => domNode,
			getPosition: () => {
				const position = source.getPosition();
				// the presentation can have more or less space than the original
				return position && {
					...position,
					preference: position.preference.length === 1 && position.preference[0] !== ContentWidgetPositionPreference.EXACT
						? [position.preference[0], position.preference[0] === ContentWidgetPositionPreference.ABOVE ? ContentWidgetPositionPreference.BELOW : ContentWidgetPositionPreference.ABOVE]
						: position.preference
				};
			},
		};
		return { widget, element };
	}

	private createOverlayWidget(source: IOverlayWidget) {
		const domNode = $('div.presentation-overlay-widget');
		const element = this.scaled(source.getDomNode());
		domNode.appendChild(element);
		const widget: IOverlayWidget = {
			getId: () => MIRROR_WIDGET_PREFIX + source.getId(),
			getDomNode: () => domNode,
			getPosition: (): IOverlayWidgetPosition | null => {
				const position = source.getPosition();
				if (position && typeof position.preference !== 'object') {
					return position;
				}
				return { preference: this.mapOverlayPosition(source.getDomNode()) };
			},
		};
		return { widget, element };
	}

	private findZone(sourceNode: HTMLElement): IViewZone | undefined {
		const contentTop = sourceNode.getBoundingClientRect().top - this.source.getContainerDomNode().getBoundingClientRect().top + this.source.getScrollTop();
		return this.source.getViewZones().find(zone => {
			const zoneTop = zone.afterLineNumber > 0 ? this.source.getBottomForLineNumber(zone.afterLineNumber) : 0;
			return Math.abs(zoneTop - contentTop) < 2;
		});
	}

	/** Widgets such as peek views place themselves on top of a view zone. */
	private mapOverlayPosition(sourceNode: HTMLElement): { top: number; left: number } {
		const zone = this.findZone(sourceNode);
		if (zone) {
			const top = zone.afterLineNumber > 0 ? this.editor.getBottomForLineNumber(zone.afterLineNumber) : 0;
			return { top: top - this.editor.getScrollTop(), left: 0 };
		}
		const sourceRect = sourceNode.getBoundingClientRect();
		const editorRect = this.source.getContainerDomNode().getBoundingClientRect();
		const sourceTop = sourceRect.top - editorRect.top;
		const layout = this.editor.getLayoutInfo();
		const sourceLayout = this.source.getLayoutInfo();
		return {
			top: sourceTop * layout.height / Math.max(1, sourceLayout.height),
			left: (sourceRect.left - editorRect.left) * layout.width / Math.max(1, sourceLayout.width)
		};
	}

	//#endregion

	/** Where a point of the source editor is in the presentation, relative to the container. */
	mapPoint(clientX: number, clientY: number): { left: number; top: number } | undefined {
		const position = this.source.getTargetAtClientPoint(clientX, clientY)?.position;
		if (!position || !this.editor.hasModel()) {
			return undefined;
		}
		const from = this.source.getScrolledVisiblePosition(position);
		const to = this.editor.getScrolledVisiblePosition(position);
		if (!from || !to) {
			return undefined;
		}
		const rect = this.source.getContainerDomNode().getBoundingClientRect();
		return {
			left: to.left + (clientX - rect.left - from.left) * this.fontRatio,
			top: to.top + (clientY - rect.top - from.top) * this.fontRatio
		};
	}
}

/**
 * Editors of the presentation must not be visible to extensions or commands, otherwise they
 * would show up as visible editors or be used as the active one.
 */
function createUnlistedEditorService(service: ICodeEditorService): ICodeEditorService {
	const none = new Emitter<never>().event;
	const overrides: Partial<ICodeEditorService> = {
		onWillCreateCodeEditor: none,
		onCodeEditorAdd: none,
		onCodeEditorRemove: none,
		willCreateCodeEditor: () => { },
		addCodeEditor: () => { },
		removeCodeEditor: () => { },
	};
	return new Proxy(service, {
		get(target, property) {
			if (Object.hasOwn(overrides, property)) {
				return overrides[property as keyof ICodeEditorService];
			}
			const value = Reflect.get(target, property, target);
			return typeof value === 'function' ? value.bind(target) : value;
		}
	});
}
