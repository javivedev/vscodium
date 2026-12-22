/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { getZoomLevel, onDidChangeZoomLevel } from '../../../../base/browser/browser.js';
import { $, addDisposableListener } from '../../../../base/browser/dom.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { Sequencer } from '../../../../base/common/async.js';
import { Emitter } from '../../../../base/common/event.js';
import { Disposable, DisposableStore, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { ConfigurationTarget, IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IContextKey, IContextKeyService } from '../../../../platform/contextkey/common/contextkey.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { ILogService } from '../../../../platform/log/common/log.js';
import { INativeDisplay, INativeHostService } from '../../../../platform/native/common/native.js';
import { INotificationService } from '../../../../platform/notification/common/notification.js';
import { IQuickInputService, IQuickPickItem } from '../../../../platform/quickinput/common/quickInput.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { applyZoom } from '../../../../platform/window/electron-browser/window.js';
import { IAuxiliaryWindow, IAuxiliaryWindowService } from '../../../services/auxiliaryWindow/browser/auxiliaryWindowService.js';
import { PresentationTheme } from '../browser/presentationTheme.js';
import { useStandardsMode } from '../browser/webviewMirror.js';
import { WorkbenchProjector } from '../browser/workbenchProjector.js';
import { displayOf, findDisplay, IDisplayLike, IPresentationService, PresentationSettingId, PresentationState, PresentationStateContext } from '../common/presentation.js';

const DISPLAY_STORAGE_KEY = 'presentation.display';

/**
 * Menus and dialogs of the operating system cannot be projected. While presenting, the ones
 * of the workbench are used. The values only live in memory, settings files do not change.
 */
const PROJECTABLE_UI: Readonly<Record<string, unknown>> = {
	'window.menuStyle': 'custom',
	'window.dialogStyle': 'custom',
	'files.simpleDialog.enable': true,
};

interface ISession {
	readonly window: IAuxiliaryWindow;
	readonly display: INativeDisplay;
	readonly theme: PresentationTheme;
	readonly store: DisposableStore;
	readonly projector: MutableDisposable<WorkbenchProjector>;
}

export class PresentationService extends Disposable implements IPresentationService {

	declare readonly _serviceBrand: undefined;

	private readonly _onDidChangeState = this._register(new Emitter<PresentationState>());
	readonly onDidChangeState = this._onDidChangeState.event;

	private _state = PresentationState.Inactive;
	get state(): PresentationState { return this._state; }

	private readonly stateContext: IContextKey<PresentationState>;
	private readonly queue = new Sequencer();
	private readonly session = this._register(new MutableDisposable<ISession & { dispose(): void }>());
	private readonly projectableUI = this._register(new MutableDisposable<DisposableStore>());
	private wantedDisplay: IDisplayLike | undefined;
	private pausedBeforeDisconnect = false;
	private starting = false;

	constructor(
		@IAuxiliaryWindowService private readonly auxiliaryWindowService: IAuxiliaryWindowService,
		@INativeHostService private readonly nativeHostService: INativeHostService,
		@IInstantiationService private readonly instantiationService: IInstantiationService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@IQuickInputService private readonly quickInputService: IQuickInputService,
		@INotificationService private readonly notificationService: INotificationService,
		@IStorageService private readonly storageService: IStorageService,
		@ILogService private readonly logService: ILogService,
		@IContextKeyService contextKeyService: IContextKeyService,
	) {
		super();

		this.stateContext = PresentationStateContext.bindTo(contextKeyService);
		this._register(nativeHostService.onDidChangeDisplay(() => this.queue.queue(() => this.handleDisplayChange())));
	}

	private setState(state: PresentationState): void {
		if (this._state !== state) {
			this._state = state;
			this.stateContext.set(state);
			this._onDidChangeState.fire(state);
		}
	}

	//#region Commands

	async start(): Promise<void> {
		// a double click on the button must not open two windows
		if (this.starting || this._state !== PresentationState.Inactive || this.configurationService.getValue<boolean>(PresentationSettingId.Enabled) === false) {
			return;
		}
		this.starting = true;
		try {
			await this.doStart();
		} finally {
			this.starting = false;
		}
	}

	private async doStart(): Promise<void> {
		const displays = await this.nativeHostService.getDisplays();
		const own = displayOf(displays, this.mainWindowBounds);
		const others = displays.filter(d => d !== own);
		const stored = this.storageService.getObject<IDisplayLike>(DISPLAY_STORAGE_KEY, StorageScope.APPLICATION);
		const display = (stored && findDisplay(others, stored)) ?? (others.length === 1 ? others[0] : others.length ? await this.pickDisplay(others) : own);
		if (display) {
			await this.queue.queue(() => this.open(display));
		}
	}

	stop(): Promise<void> {
		return this.queue.queue(async () => this.doStop());
	}

	private doStop(): void {
		this.session.clear();
		this.projectableUI.clear();
		this.wantedDisplay = undefined;
		this.pausedBeforeDisconnect = false;
		this.setState(PresentationState.Inactive);
	}

	pause(): void {
		const session = this.session.value;
		if (this._state !== PresentationState.Presenting || !session) {
			return;
		}
		session.projector.value?.freeze();
		if (this.configurationService.getValue<string>(PresentationSettingId.PauseMode) === 'neutral') {
			this.showNeutral(session);
		}
		this.setState(PresentationState.Paused);
	}

	resume(): void {
		if (this._state === PresentationState.Paused && this.session.value) {
			this.setState(PresentationState.Presenting);
			this.project(this.session.value);
		}
	}

	resynchronize(): void {
		if (this._state === PresentationState.Presenting && this.session.value) {
			this.project(this.session.value);
		}
	}

	async selectDisplay(): Promise<void> {
		const displays = await this.nativeHostService.getDisplays();
		const display = await this.pickDisplay(displays);
		if (!display) {
			return;
		}
		this.storageService.store(DISPLAY_STORAGE_KEY, JSON.stringify({ id: display.id, label: display.label, bounds: display.bounds }), StorageScope.APPLICATION, StorageTarget.MACHINE);
		if (this._state !== PresentationState.Inactive && this.session.value?.display.id !== display.id) {
			await this.queue.queue(() => this.reopen(display));
		}
	}

	async toggleFullScreen(): Promise<void> {
		const session = this.session.value;
		if (session) {
			await this.nativeHostService.toggleFullScreen({ targetWindowId: session.window.window.vscodeWindowId });
		}
	}

	//#endregion

	//#region Displays

	private get mainWindowBounds() {
		return { x: mainWindow.screenX, y: mainWindow.screenY, width: mainWindow.outerWidth, height: mainWindow.outerHeight };
	}

	private async pickDisplay(displays: readonly INativeDisplay[]): Promise<INativeDisplay | undefined> {
		const own = displayOf(displays, this.mainWindowBounds);
		type DisplayItem = IQuickPickItem & { display: INativeDisplay };
		const items = displays.map((display, index): DisplayItem => ({
			display,
			label: display.label || localize('presentation.display', "Display {0}", index + 1),
			description: `${Math.round(display.bounds.width * display.scaleFactor)} \u00D7 ${Math.round(display.bounds.height * display.scaleFactor)}`,
			detail: display === own ? localize('presentation.ownDisplay', "This window is on this display") : undefined,
		}));
		const picked = await this.quickInputService.pick(items, { placeHolder: localize('presentation.pickDisplay', "Select the display for the presentation") });
		return picked?.display;
	}

	private async handleDisplayChange(): Promise<void> {
		if (this._state === PresentationState.Inactive || !this.wantedDisplay) {
			return;
		}
		const display = findDisplay(await this.nativeHostService.getDisplays(), this.wantedDisplay);
		if (!display) {
			if (this.session.value) {
				this.logService.info('[presentation] display was disconnected');
				this.pausedBeforeDisconnect = this._state === PresentationState.Paused;
				this.setState(PresentationState.WaitingForDisplay);
				this.session.clear();
				this.notificationService.info(localize('presentation.disconnected', "The presentation display was disconnected. The presentation continues when it is connected again."));
			}
			return;
		}
		const current = this.session.value?.display;
		if (!current || current.id !== display.id || JSON.stringify(current.bounds) !== JSON.stringify(display.bounds)) {
			await this.reopen(display);
		}
	}

	private async reopen(display: INativeDisplay): Promise<void> {
		const paused = this._state === PresentationState.Paused || (this._state === PresentationState.WaitingForDisplay && this.pausedBeforeDisconnect);
		// closing the window on purpose does not end the session
		this.setState(PresentationState.WaitingForDisplay);
		this.session.clear();
		await this.open(display);
		if (paused) {
			this.pause();
		}
	}

	//#endregion

	//#region Window

	private async open(display: INativeDisplay): Promise<void> {
		const store = new DisposableStore();
		try {
			this.useProjectableUI();
			const theme = store.add(this.instantiationService.createInstance(PresentationTheme));
			await theme.initialize();

			const { x, y, width, height } = display.workArea;
			const window = store.add(await this.auxiliaryWindowService.open({
				bounds: { x, y, width, height },
				zoomLevel: 0,
				noBackgroundThrottling: true,
				prepareWindow: useStandardsMode,
				backgroundColor: theme.getColorTheme().getColor('editor.background')?.toString(),
			}));
			window.window.document.title = localize('presentation.title', "Presentation");
			window.container.style.display = 'none';
			// menus, dialogs and commands belong to the window of the presenter, also after a click here
			window.window.document.hasFocus = () => false;
			// the zoom of all windows can be changed, but the presentation has its own
			store.add(onDidChangeZoomLevel(windowId => {
				if (windowId === window.window.vscodeWindowId && getZoomLevel(window.window) !== 0) {
					applyZoom(0, window.window);
				}
			}));
			await window.whenStylesHaveLoaded;

			const projector = store.add(new MutableDisposable<WorkbenchProjector>());
			const session = { window, display, theme, store, projector, dispose: () => store.dispose() };

			store.add(window.onUnload(() => {
				// closed by the user, or by the system
				if (this.session.value === session) {
					this.queue.queue(async () => {
						if (this.session.value === session) {
							this.doStop();
						}
					});
				}
			}));
			for (const type of ['keydown', 'keypress', 'beforeinput', 'paste', 'drop', 'contextmenu', 'wheel']) {
				store.add(addDisposableListener(window.window, type, e => { e.preventDefault(); e.stopImmediatePropagation(); }, { capture: true, passive: false }));
			}

			this.wantedDisplay = display;
			this.session.value = session;
			this.project(session);
			this.setState(PresentationState.Presenting);

			if (this.configurationService.getValue<boolean>(PresentationSettingId.FullScreen) && !await this.nativeHostService.isFullScreen({ targetWindowId: window.window.vscodeWindowId })) {
				await this.nativeHostService.toggleFullScreen({ targetWindowId: window.window.vscodeWindowId });
			}
			await this.nativeHostService.focusWindow({ targetWindowId: mainWindow.vscodeWindowId });
		} catch (error) {
			if (this.session.value) {
				this.session.clear();
			} else {
				store.dispose();
			}
			this.doStop();
			this.logService.error('[presentation] cannot start', error);
			this.notificationService.error(localize('presentation.startFailed', "Unable to start the presentation: {0}", error instanceof Error ? error.message : String(error)));
		}
	}

	private project(session: ISession): void {
		session.projector.clear();
		// eslint-disable-next-line no-restricted-syntax
		session.window.window.document.querySelector('.presentation-neutral')?.remove();
		session.projector.value = this.instantiationService.createInstance(WorkbenchProjector, session.theme, session.window.window, (frameName, reset) => this.nativeHostService.getWebviewSnapshot(frameName, reset));
	}

	private showNeutral(session: ISession): void {
		const neutral = $('div.presentation-neutral');
		neutral.textContent = localize('presentation.paused', "Presentation paused");
		session.window.window.document.body.append(neutral);
	}

	private useProjectableUI(): void {
		if (this.projectableUI.value) {
			return;
		}
		const store = new DisposableStore();
		for (const [key, value] of Object.entries(PROJECTABLE_UI)) {
			const previous = this.configurationService.inspect(key).memoryValue;
			void this.configurationService.updateValue(key, value, ConfigurationTarget.MEMORY);
			store.add(toDisposable(() => void this.configurationService.updateValue(key, previous, ConfigurationTarget.MEMORY)));
		}
		this.projectableUI.value = store;
	}

	//#endregion
}
