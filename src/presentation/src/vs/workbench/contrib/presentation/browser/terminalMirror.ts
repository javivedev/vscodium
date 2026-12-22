/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { Terminal as RawXtermTerminal } from '@xterm/xterm';
import { mainWindow } from '../../../../base/browser/window.js';
import { getWindow, scheduleAtNextAnimationFrame } from '../../../../base/browser/dom.js';
import { RunOnceScheduler } from '../../../../base/common/async.js';
import { Disposable, IDisposable, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IContextKeyService } from '../../../../platform/contextkey/common/contextkey.js';
import { IKeybindingService } from '../../../../platform/keybinding/common/keybinding.js';
import { PANEL_BACKGROUND } from '../../../common/theme.js';
import { ansiColorIdentifiers, TERMINAL_BACKGROUND_COLOR, TERMINAL_CURSOR_BACKGROUND_COLOR, TERMINAL_CURSOR_FOREGROUND_COLOR, TERMINAL_FOREGROUND_COLOR, TERMINAL_SELECTION_BACKGROUND_COLOR } from '../../terminal/common/terminalColorRegistry.js';
import { ITerminalInstance } from '../../terminal/browser/terminal.js';
import { TerminalInstance } from '../../terminal/browser/terminalInstance.js';
import { XtermAddonImporter } from '../../terminal/browser/xterm/xtermAddonImporter.js';
import { fitTerminalFontSize, getPresentationZoom, PresentationSettingId } from '../common/presentation.js';
import { PresentationTheme } from './presentationTheme.js';

/** Text of the lines that are visible in a terminal. */
export function visibleTerminalText(terminal: RawXtermTerminal): string {
	const buffer = terminal.buffer.active;
	const lines: string[] = [buffer.type];
	for (let row = 0; row < terminal.rows; row++) {
		lines.push(buffer.getLine(buffer.baseY + row)?.translateToString(true) ?? '');
	}
	return lines.join('\n');
}

/**
 * A real xterm.js terminal that shows the output of a terminal instance. It has no connection
 * to the process: nothing it produces is ever sent anywhere.
 */
export class TerminalMirror extends Disposable {

	private terminal: RawXtermTerminal | undefined;
	private readonly sync = this._register(new MutableDisposable<IDisposable>());
	private readonly verify = this._register(new RunOnceScheduler(() => this.verifyContents(), 250));
	private width = 0;
	private height = 0;
	private serialize: (() => string) | undefined;
	private cellAtWanted: { fontSize: number; width: number; height: number } | undefined;
	private frozen = false;
	private limited: string | undefined;

	constructor(
		private readonly theme: PresentationTheme,
		private readonly instance: ITerminalInstance,
		private readonly source: RawXtermTerminal,
		readonly container: HTMLElement,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@IKeybindingService private readonly keybindingService: IKeybindingService,
		@IContextKeyService private readonly contextKeyService: IContextKeyService,
	) {
		super();

		this._register(theme.onDidColorThemeChange(() => {
			if (this.terminal) {
				this.terminal.options.theme = this.getTheme();
				container.style.backgroundColor = this.terminal.options.theme.background ?? '';
			}
		}));
		this._register(configurationService.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration(PresentationSettingId.TerminalFontSize) || e.affectsConfiguration(PresentationSettingId.Zoom) || e.affectsConfiguration(PresentationSettingId.TerminalMatchSize) || e.affectsConfiguration('terminal.integrated')) {
				this.cellAtWanted = undefined;
				this.applyFont();
			}
		}));
		this._register(toDisposable(() => this.releaseLimit()));

		void this.create();
	}

	private async create(): Promise<void> {
		const [Terminal, SerializeAddon] = await Promise.all([
			TerminalInstance.getXtermConstructor(this.keybindingService, this.contextKeyService),
			new XtermAddonImporter().importAddon('serialize')
		]);
		if (this._store.isDisposed) {
			return;
		}

		const addon = new SerializeAddon();
		this.source.loadAddon(addon);
		this._register(toDisposable(() => addon.dispose()));
		this.serialize = () => addon.serialize();

		const { options } = this.source;
		const terminal = this.terminal = this._register(new Terminal({
			allowProposedApi: true,
			cols: this.source.cols,
			rows: this.source.rows,
			disableStdin: true,
			documentOverride: mainWindow.document,
			scrollback: options.scrollback,
			theme: this.getTheme(),
			drawBoldTextInBrightColors: options.drawBoldTextInBrightColors,
			fontFamily: options.fontFamily,
			fontWeight: options.fontWeight,
			fontWeightBold: options.fontWeightBold,
			fontSize: this.wantedFontSize,
			letterSpacing: options.letterSpacing,
			lineHeight: options.lineHeight,
			minimumContrastRatio: options.minimumContrastRatio,
			tabStopWidth: options.tabStopWidth,
			cursorStyle: options.cursorStyle,
			showCursorImmediately: true,
			cursorInactiveStyle: options.cursorStyle ?? 'block',
			scrollOnEraseInDisplay: options.scrollOnEraseInDisplay,
			rescaleOverlappingGlyphs: options.rescaleOverlappingGlyphs,
		}));
		terminal.attachCustomKeyEventHandler(() => false);
		terminal.attachCustomWheelEventHandler(() => false);
		this.container.style.backgroundColor = terminal.options.theme?.background ?? '';
		terminal.open(this.container);

		this.snapshot();
		this.applyFont();
	}

	/** Copies the current contents and follows the output from there. */
	private snapshot(): void {
		const terminal = this.terminal;
		if (!terminal || !this.serialize) {
			return;
		}
		terminal.reset();
		terminal.resize(this.source.cols, this.source.rows);
		terminal.write(this.serialize());

		const listeners: IDisposable[] = [
			this.instance.onData(data => terminal.write(data)),
			this.source.onResize(({ cols, rows }) => {
				terminal.resize(cols, rows);
				this.applyFont();
			}),
			this.source.onScroll(() => this.syncViewport()),
			this.source.onRender(() => this.syncViewport()),
			this.source.onSelectionChange(() => this.syncSelection()),
			this.source.onWriteParsed(() => this.verify.schedule()),
		];
		this.sync.value = toDisposable(() => listeners.forEach(l => l.dispose()));
		this.syncSelection();
	}

	resynchronize(): void {
		if (!this.frozen) {
			this.snapshot();
			this.applyFont();
		}
	}

	freeze(): void {
		this.frozen = true;
		this.sync.clear();
		this.verify.cancel();
	}

	private syncViewport(): void {
		const terminal = this.terminal;
		if (terminal) {
			// both buffers can have a different length for a moment, the distance to the end is stable
			const { viewportY, baseY } = this.source.buffer.active;
			const target = Math.max(0, terminal.buffer.active.baseY - (baseY - viewportY));
			if (terminal.buffer.active.viewportY !== target) {
				terminal.scrollToLine(target);
			}
		}
	}

	private syncSelection(): void {
		const terminal = this.terminal;
		const selection = this.source.getSelectionPosition();
		if (!terminal) {
			return;
		}
		if (!selection) {
			terminal.clearSelection();
			return;
		}
		const { start, end } = selection;
		terminal.select(start.x, start.y, (end.y - start.y) * terminal.cols + end.x - start.x);
	}

	/** Recovers when something was written that is not output of the process. */
	private verifyContents(): void {
		if (this.terminal && !this.frozen && visibleTerminalText(this.terminal) !== visibleTerminalText(this.source)) {
			this.snapshot();
		}
	}

	layout(width: number, height: number): void {
		if (this.width !== width || this.height !== height) {
			this.width = width;
			this.height = height;
			this.applyFont();
		}
	}

	private get wantedFontSize(): number {
		return Math.round(this.configurationService.getValue<number>(PresentationSettingId.TerminalFontSize) * getPresentationZoom(this.configurationService));
	}

	private measureCell(): { width: number; height: number } | undefined {
		// eslint-disable-next-line no-restricted-syntax
		const screen = this.terminal?.element?.querySelector('.xterm-screen');
		if (!this.terminal || !screen) {
			return undefined;
		}
		const { width, height } = screen.getBoundingClientRect();
		return width && height ? { width: width / this.terminal.cols, height: height / this.terminal.rows } : undefined;
	}

	private applyFont(): void {
		const terminal = this.terminal;
		if (!terminal || !this.width || !this.height) {
			return;
		}
		const wanted = this.wantedFontSize;
		if (this.cellAtWanted?.fontSize !== wanted) {
			terminal.options.fontFamily = this.source.options.fontFamily;
			terminal.options.fontSize = wanted;
			this._register(scheduleAtNextAnimationFrame(getWindow(this.container), () => {
				const cell = this.measureCell();
				if (cell) {
					this.cellAtWanted = { fontSize: wanted, ...cell };
					this.applyFont();
				}
			}));
			return;
		}

		const available = { width: this.width - 24, height: this.height - 4 };
		if (this.configurationService.getValue<boolean>(PresentationSettingId.TerminalMatchSize)) {
			this.limitSource(Math.floor(available.width / this.cellAtWanted.width), Math.floor(available.height / this.cellAtWanted.height));
		} else {
			this.releaseLimit();
		}
		terminal.options.fontSize = fitTerminalFontSize(wanted, this.cellAtWanted, { cols: this.source.cols, rows: this.source.rows }, available);
	}

	/**
	 * A process has a single size. To make a large font possible for the audience, the terminal
	 * of the teacher does not use more columns and rows than fit into the presentation.
	 */
	private limitSource(cols: number, rows: number): void {
		const limit = `${Math.max(20, cols)}x${Math.max(5, rows)}`;
		if (this.limited !== limit) {
			this.limited = limit;
			this.instance.setOverrideDimensions({ cols: Math.max(20, cols), rows: Math.max(5, rows) });
		}
	}

	private releaseLimit(): void {
		if (this.limited) {
			this.limited = undefined;
			if (!this.instance.isDisposed) {
				(this.instance as TerminalInstance).setOverrideDimensions(undefined);
			}
		}
	}

	private getTheme() {
		const theme = this.theme.getColorTheme();
		const css = (id: string) => theme.getColor(id)?.toString();
		const ansi = ansiColorIdentifiers.map(id => css(id));
		return {
			background: css(TERMINAL_BACKGROUND_COLOR) ?? css(PANEL_BACKGROUND),
			foreground: css(TERMINAL_FOREGROUND_COLOR),
			cursor: css(TERMINAL_CURSOR_FOREGROUND_COLOR) ?? css(TERMINAL_FOREGROUND_COLOR),
			cursorAccent: css(TERMINAL_CURSOR_BACKGROUND_COLOR) ?? css(TERMINAL_BACKGROUND_COLOR) ?? css(PANEL_BACKGROUND),
			selectionBackground: css(TERMINAL_SELECTION_BACKGROUND_COLOR),
			selectionInactiveBackground: css(TERMINAL_SELECTION_BACKGROUND_COLOR),
			black: ansi[0], red: ansi[1], green: ansi[2], yellow: ansi[3], blue: ansi[4], magenta: ansi[5], cyan: ansi[6], white: ansi[7],
			brightBlack: ansi[8], brightRed: ansi[9], brightGreen: ansi[10], brightYellow: ansi[11], brightBlue: ansi[12], brightMagenta: ansi[13], brightCyan: ansi[14], brightWhite: ansi[15],
		};
	}
}
