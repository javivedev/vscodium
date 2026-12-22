/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Event } from '../../../../base/common/event.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { RawContextKey } from '../../../../platform/contextkey/common/contextkey.js';
import { createDecorator } from '../../../../platform/instantiation/common/instantiation.js';
import { localize } from '../../../../nls.js';

export const IPresentationService = createDecorator<IPresentationService>('presentationService');

export const enum PresentationState {
	/** No presentation. */
	Inactive = 'inactive',
	/** The presentation window shows live changes. */
	Presenting = 'presenting',
	/** The presentation window shows the last view or a neutral screen. */
	Paused = 'paused',
	/** The display of the presentation is gone, the session continues when it is back. */
	WaitingForDisplay = 'waitingForDisplay',
}

export const enum PresentationSettingId {
	Enabled = 'presentation.enabled',
	Theme = 'presentation.theme',
	EditorFontSize = 'presentation.editor.fontSize',
	TerminalFontSize = 'presentation.terminal.fontSize',
	TerminalMatchSize = 'presentation.terminal.matchPresentationSize',
	Zoom = 'presentation.zoom',
	ZoomLevel = 'presentation.window.zoomLevel',
	FullScreen = 'presentation.fullscreen',
	CursorStyle = 'presentation.cursorStyle',
	SyncCursor = 'presentation.sync.cursor',
	SyncPointer = 'presentation.sync.pointer',
	SyncEditor = 'presentation.sync.editor',
	SyncTerminal = 'presentation.sync.terminal',
	SyncExplorer = 'presentation.sync.explorer',
	SyncGit = 'presentation.sync.git',
	SyncPanels = 'presentation.sync.panels',
	SyncNotifications = 'presentation.sync.notifications',
	PauseMode = 'presentation.pauseMode',
	HideAuthentication = 'presentation.privacy.hideAuthentication',
}

export const PresentationStateContext = new RawContextKey<PresentationState>('presentationState', PresentationState.Inactive, localize('presentationState', "The state of Presentation Mode"));

/** Percentages that the buttons go through. */
export const PRESENTATION_ZOOM_STEPS: readonly number[] = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300];

export function nextZoom(current: number, direction: 1 | -1): number {
	const steps = PRESENTATION_ZOOM_STEPS;
	return direction > 0
		? steps.find(s => s > current) ?? steps[steps.length - 1]
		: steps.findLast(s => s < current) ?? steps[0];
}

/** Factor for everything in the presentation. */
export function getPresentationZoom(configurationService: IConfigurationService): number {
	const zoom = Number(configurationService.getValue(PresentationSettingId.Zoom)) || 100;
	return Math.min(PRESENTATION_ZOOM_STEPS[PRESENTATION_ZOOM_STEPS.length - 1], Math.max(PRESENTATION_ZOOM_STEPS[0], zoom)) / 100;
}

export interface IPresentationService {
	readonly _serviceBrand: undefined;

	readonly onDidChangeState: Event<PresentationState>;
	readonly state: PresentationState;

	/** Starts presenting. Asks for a display when there is more than one candidate. */
	start(): Promise<void>;
	stop(): Promise<void>;
	pause(): void;
	resume(): void;
	/** Drops everything that was replicated and builds it again. */
	resynchronize(): void;
	/** Lets the user pick the display. Moves a running presentation. */
	selectDisplay(): Promise<void>;
	toggleFullScreen(): Promise<void>;
}

export interface IRect {
	readonly left: number;
	readonly top: number;
	readonly width: number;
	readonly height: number;
}

/**
 * Maps one axis of the workbench of the teacher to the presentation. Bars keep their
 * proportions, the area of the editors and the panel takes the remaining space.
 */
export class AxisMapping {

	private readonly flexStart: number;
	private readonly flexEnd: number;

	constructor(
		private readonly sourceSize: number,
		private readonly targetSize: number,
		private readonly sourceFlexStart: number,
		private readonly sourceFlexEnd: number,
		readonly scale: number
	) {
		this.flexStart = sourceFlexStart * scale;
		this.flexEnd = Math.max(this.flexStart, targetSize - (sourceSize - sourceFlexEnd) * scale);
	}

	map(value: number): number {
		if (value <= this.sourceFlexStart) {
			return value * this.scale;
		}
		if (value >= this.sourceFlexEnd) {
			return this.targetSize - (this.sourceSize - value) * this.scale;
		}
		return this.flexStart + (value - this.sourceFlexStart) * (this.flexEnd - this.flexStart) / (this.sourceFlexEnd - this.sourceFlexStart);
	}
}

/** Smallest share of the presentation that is kept for the editors and the panel. */
const MIN_FLEX_SHARE = 0.4;

/**
 * Scale for everything that is not an editor or a terminal.
 */
export function computeChromeScale(source: { width: number; height: number }, target: { width: number; height: number }, chrome: { width: number; height: number }, zoomLevel: number, zoom = 1): number {
	const fit = Math.min(target.width / source.width, target.height / source.height);
	const scale = fit * Math.pow(1.2, zoomLevel) * zoom;
	const maxWidth = chrome.width > 0 ? target.width * (1 - MIN_FLEX_SHARE) / chrome.width : Number.POSITIVE_INFINITY;
	const maxHeight = chrome.height > 0 ? target.height * (1 - MIN_FLEX_SHARE) / chrome.height : Number.POSITIVE_INFINITY;
	return Math.max(0.1, Math.min(scale, maxWidth, maxHeight));
}

export interface IDisplayLike {
	readonly id: number;
	readonly label: string;
	readonly bounds: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}

/**
 * Finds the display used by a presentation. The id can change when a projector is plugged
 * in again, that is why the label and the size are used as a fallback.
 */
export function findDisplay<T extends IDisplayLike>(displays: readonly T[], wanted: IDisplayLike): T | undefined {
	return displays.find(d => d.id === wanted.id)
		?? displays.find(d => d.label === wanted.label && d.bounds.width === wanted.bounds.width && d.bounds.height === wanted.bounds.height);
}

/** The display that contains most of the given rectangle. */
export function displayOf<T extends IDisplayLike>(displays: readonly T[], rect: { x: number; y: number; width: number; height: number }): T | undefined {
	let best: T | undefined;
	let bestArea = 0;
	for (const display of displays) {
		const { x, y, width, height } = display.bounds;
		const area = Math.max(0, Math.min(x + width, rect.x + rect.width) - Math.max(x, rect.x)) * Math.max(0, Math.min(y + height, rect.y + rect.height) - Math.max(y, rect.y));
		if (area > bestArea) {
			bestArea = area;
			best = display;
		}
	}
	return best;
}

/** Largest font size, not above the wanted one, that shows all cells of a terminal. */
export function fitTerminalFontSize(wanted: number, cellAtWanted: { width: number; height: number }, grid: { cols: number; rows: number }, available: { width: number; height: number }): number {
	const ratio = Math.min(1, available.width / (cellAtWanted.width * grid.cols), available.height / (cellAtWanted.height * grid.rows));
	return Math.max(4, Math.floor(wanted * ratio * 10) / 10);
}
