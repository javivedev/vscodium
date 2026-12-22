/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Codicon } from '../../../../base/common/codicons.js';
import { KeyChord, KeyCode, KeyMod } from '../../../../base/common/keyCodes.js';
import { Disposable, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { localize, localize2 } from '../../../../nls.js';
import { Categories } from '../../../../platform/action/common/actionCommonCategories.js';
import { ICommandActionTitle } from '../../../../platform/action/common/action.js';
import { Action2, MenuId, MenuRegistry, registerAction2 } from '../../../../platform/actions/common/actions.js';
import { ConfigurationTarget, IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { ConfigurationScope, Extensions as ConfigurationExtensions, IConfigurationPropertySchema, IConfigurationRegistry } from '../../../../platform/configuration/common/configurationRegistry.js';
import { ContextKeyExpr, ContextKeyExpression } from '../../../../platform/contextkey/common/contextkey.js';
import { InstantiationType, registerSingleton } from '../../../../platform/instantiation/common/extensions.js';
import { ServicesAccessor } from '../../../../platform/instantiation/common/instantiation.js';
import { KeybindingWeight } from '../../../../platform/keybinding/common/keybindingsRegistry.js';
import { IQuickInputService, IQuickPickItem } from '../../../../platform/quickinput/common/quickInput.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { IPreferencesService } from '../../../services/preferences/common/preferences.js';
import { IStatusbarEntry, IStatusbarEntryAccessor, IStatusbarService, StatusbarAlignment } from '../../../services/statusbar/browser/statusbar.js';
import { IWorkbenchThemeService } from '../../../services/themes/common/workbenchThemeService.js';
import { getPresentationZoom, IPresentationService, nextZoom, PRESENTATION_ZOOM_STEPS, PresentationSettingId, PresentationState, PresentationStateContext } from '../common/presentation.js';
import { PresentationService } from './presentationService.js';

registerSingleton(IPresentationService, PresentationService, InstantiationType.Delayed);

//#region Settings

const toggle = (defaultValue: boolean, description: string): IConfigurationPropertySchema => ({ type: 'boolean', default: defaultValue, scope: ConfigurationScope.APPLICATION, description });

Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'presentation',
	order: 25,
	title: localize('presentationConfiguration', "Presentation Mode"),
	type: 'object',
	properties: {
		[PresentationSettingId.Enabled]: toggle(true, localize('presentation.enabled', "Controls whether Presentation Mode can be started.")),
		[PresentationSettingId.Theme]: { type: 'string', default: 'Light Modern', scope: ConfigurationScope.APPLICATION, description: localize('presentation.theme', "Color theme of the presentation window. The theme of the main window does not change.") },
		[PresentationSettingId.EditorFontSize]: { type: 'number', default: 24, minimum: 6, maximum: 100, scope: ConfigurationScope.APPLICATION, description: localize('presentation.editor.fontSize', "Font size in pixels of the editors in the presentation window.") },
		[PresentationSettingId.TerminalFontSize]: { type: 'number', default: 22, minimum: 6, maximum: 100, scope: ConfigurationScope.APPLICATION, description: localize('presentation.terminal.fontSize', "Font size in pixels of the terminals in the presentation window. It is reduced when the terminal does not fit.") },
		[PresentationSettingId.TerminalMatchSize]: toggle(true, localize('presentation.terminal.matchPresentationSize', "Controls whether terminals use at most the columns and rows that fit into the presentation window, so that the configured font size can be used. Otherwise the font is reduced.")),
		[PresentationSettingId.Zoom]: { type: 'number', default: 100, minimum: PRESENTATION_ZOOM_STEPS[0], maximum: PRESENTATION_ZOOM_STEPS[PRESENTATION_ZOOM_STEPS.length - 1], scope: ConfigurationScope.APPLICATION, description: localize('presentation.zoom', "Zoom in percent of everything in the presentation window. The buttons in the status bar change it. The main window keeps its own zoom.") },
		[PresentationSettingId.ZoomLevel]: { type: 'number', default: 1, minimum: -3, maximum: 5, scope: ConfigurationScope.APPLICATION, description: localize('presentation.window.zoomLevel', "Zoom level of bars, views and menus in the presentation window. With 0 they have the same proportions as in the main window.") },
		[PresentationSettingId.FullScreen]: toggle(true, localize('presentation.fullscreen', "Controls whether the presentation window opens in full screen.")),
		[PresentationSettingId.CursorStyle]: {
			type: 'string', enum: ['normal', 'highlighted'], default: 'highlighted', scope: ConfigurationScope.APPLICATION,
			enumDescriptions: [localize('presentation.cursorStyle.normal', "A thin line."), localize('presentation.cursorStyle.highlighted', "A thick line that is easy to find from a distance.")],
			description: localize('presentation.cursorStyle', "Controls how the editor cursor looks in the presentation window.")
		},
		[PresentationSettingId.SyncCursor]: toggle(true, localize('presentation.sync.cursor', "Controls whether cursors and selections of editors are shown.")),
		[PresentationSettingId.SyncPointer]: toggle(true, localize('presentation.sync.pointer', "Controls whether the mouse pointer is shown.")),
		[PresentationSettingId.SyncEditor]: toggle(true, localize('presentation.sync.editor', "Controls whether the contents of editors are shown.")),
		[PresentationSettingId.SyncTerminal]: toggle(true, localize('presentation.sync.terminal', "Controls whether the contents of terminals are shown.")),
		[PresentationSettingId.SyncExplorer]: toggle(true, localize('presentation.sync.explorer', "Controls whether the contents of the Explorer are shown.")),
		[PresentationSettingId.SyncGit]: toggle(true, localize('presentation.sync.git', "Controls whether the contents of Source Control are shown.")),
		[PresentationSettingId.SyncPanels]: toggle(true, localize('presentation.sync.panels', "Controls whether the panel is shown.")),
		[PresentationSettingId.SyncNotifications]: toggle(true, localize('presentation.sync.notifications', "Controls whether notifications are shown.")),
		[PresentationSettingId.PauseMode]: {
			type: 'string', enum: ['freeze', 'neutral'], default: 'freeze', scope: ConfigurationScope.APPLICATION,
			enumDescriptions: [localize('presentation.pauseMode.freeze', "Keep the last view."), localize('presentation.pauseMode.neutral', "Show a neutral screen.")],
			description: localize('presentation.pauseMode', "Controls what the audience sees while the presentation is paused.")
		},
		[PresentationSettingId.HideAuthentication]: toggle(true, localize('presentation.privacy.hideAuthentication', "Controls whether password prompts, and dialogs and notifications about signing in are hidden. Secrets typed in a terminal or an editor are not detected.")),
	}
});

//#endregion

//#region Commands

const PresentationMenu = new MenuId('MenubarPresentationMenu');
// the state is not known while the window opens
const isActive = ContextKeyExpr.or(...[PresentationState.Presenting, PresentationState.Paused, PresentationState.WaitingForDisplay].map(s => PresentationStateContext.isEqualTo(s)))!;
const isEnabled = ContextKeyExpr.equals(`config.${PresentationSettingId.Enabled}`, true);

MenuRegistry.appendMenuItem(MenuId.MenubarViewMenu, {
	group: '2_appearance',
	order: 3,
	title: localize({ key: 'miPresentationMode', comment: ['&& denotes a mnemonic'] }, "Presentation &&Mode"),
	submenu: PresentationMenu,
	when: isEnabled
});

interface IPresentationCommand {
	readonly id: string;
	readonly title: ICommandActionTitle;
	readonly group: string;
	readonly order: number;
	readonly when?: ContextKeyExpression;
	readonly key?: KeyCode;
	run(accessor: ServicesAccessor): unknown;
}

function registerPresentationCommand(command: IPresentationCommand): void {
	const precondition = ContextKeyExpr.and(isEnabled, command.when);
	registerAction2(class extends Action2 {
		constructor() {
			super({
				id: `workbench.action.presentation.${command.id}`,
				title: command.title,
				category: Categories.View,
				f1: true,
				precondition,
				keybinding: command.key ? { weight: KeybindingWeight.WorkbenchContrib, primary: KeyChord(KeyMod.CtrlCmd | KeyCode.KeyK, KeyMod.Alt | command.key), when: precondition } : undefined,
				menu: { id: PresentationMenu, group: command.group, order: command.order }
			});
		}
		override async run(accessor: ServicesAccessor): Promise<void> {
			await command.run(accessor);
		}
	});
}

function setZoom(accessor: ServicesAccessor, compute: (current: number) => number): Promise<void> {
	const configurationService = accessor.get(IConfigurationService);
	return configurationService.updateValue(PresentationSettingId.Zoom, compute(Math.round(getPresentationZoom(configurationService) * 100)), ConfigurationTarget.USER);
}

registerPresentationCommand({ id: 'start', title: localize2('presentation.start', "Start Presentation"), group: '1_session', order: 1, when: isActive.negate(), key: KeyCode.KeyP, run: a => a.get(IPresentationService).start() });
registerPresentationCommand({ id: 'stop', title: localize2('presentation.stop', "Stop Presentation"), group: '1_session', order: 2, when: isActive, key: KeyCode.KeyX, run: a => a.get(IPresentationService).stop() });
registerPresentationCommand({ id: 'pause', title: localize2('presentation.pause', "Pause Presentation"), group: '1_session', order: 3, when: PresentationStateContext.isEqualTo(PresentationState.Presenting), key: KeyCode.KeyU, run: a => a.get(IPresentationService).pause() });
registerPresentationCommand({ id: 'resume', title: localize2('presentation.resume', "Resume Presentation"), group: '1_session', order: 4, when: PresentationStateContext.isEqualTo(PresentationState.Paused), key: KeyCode.KeyU, run: a => a.get(IPresentationService).resume() });
registerPresentationCommand({ id: 'resynchronize', title: localize2('presentation.resynchronize', "Resynchronize Presentation"), group: '1_session', order: 5, when: PresentationStateContext.isEqualTo(PresentationState.Presenting), run: a => a.get(IPresentationService).resynchronize() });
registerPresentationCommand({ id: 'selectDisplay', title: localize2('presentation.selectDisplay', "Select Presentation Display"), group: '2_window', order: 1, run: a => a.get(IPresentationService).selectDisplay() });
registerPresentationCommand({ id: 'toggleFullScreen', title: localize2('presentation.toggleFullScreen', "Toggle Presentation Full Screen"), group: '2_window', order: 2, when: ContextKeyExpr.or(PresentationStateContext.isEqualTo(PresentationState.Presenting), PresentationStateContext.isEqualTo(PresentationState.Paused)), run: a => a.get(IPresentationService).toggleFullScreen() });
registerPresentationCommand({ id: 'zoomIn', title: localize2('presentation.zoomIn', "Zoom In Presentation"), group: '3_appearance', order: 1, key: KeyCode.Equal, run: a => setZoom(a, zoom => nextZoom(zoom, 1)) });
registerPresentationCommand({ id: 'zoomOut', title: localize2('presentation.zoomOut', "Zoom Out Presentation"), group: '3_appearance', order: 2, key: KeyCode.Minus, run: a => setZoom(a, zoom => nextZoom(zoom, -1)) });
registerPresentationCommand({ id: 'zoomReset', title: localize2('presentation.zoomReset', "Reset Presentation Zoom"), group: '3_appearance', order: 3, key: KeyCode.Digit0, run: a => setZoom(a, () => 100) });
registerPresentationCommand({
	id: 'changeTheme', title: localize2('presentation.changeTheme', "Change Presentation Theme"), group: '3_appearance', order: 4, run: async a => {
		const configurationService = a.get(IConfigurationService);
		const quickInputService = a.get(IQuickInputService);
		const themes = await a.get(IWorkbenchThemeService).getColorThemes();
		const current = configurationService.getValue<string>(PresentationSettingId.Theme);
		const items = themes.map((t): IQuickPickItem => ({ id: t.settingsId, label: t.label, description: t.description })).sort((x, y) => x.label.localeCompare(y.label));
		const picked = await quickInputService.pick(items, { placeHolder: localize('presentation.pickTheme', "Select the color theme of the presentation"), activeItem: items.find(i => i.id === current) });
		if (picked) {
			await configurationService.updateValue(PresentationSettingId.Theme, picked.id, ConfigurationTarget.USER);
		}
	}
});
registerPresentationCommand({ id: 'settings', title: localize2('presentation.settings', "Presentation Settings"), group: '4_settings', order: 1, run: a => a.get(IPreferencesService).openSettings({ jsonEditor: false, query: '@id:presentation.*' }) });

//#endregion

class PresentationStatus extends Disposable implements IWorkbenchContribution {

	static readonly ID = 'workbench.contrib.presentationStatus';

	private readonly entry = this._register(new MutableDisposable<IStatusbarEntryAccessor>());
	private readonly zoomEntries: IStatusbarEntryAccessor[] = [];
	private readonly stopEntry = this._register(new MutableDisposable<IStatusbarEntryAccessor>());

	constructor(
		@IPresentationService private readonly presentationService: IPresentationService,
		@IStatusbarService private readonly statusbarService: IStatusbarService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
	) {
		super();
		this._register(presentationService.onDidChangeState(() => this.update()));
		this._register(configurationService.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration(PresentationSettingId.Enabled) || e.affectsConfiguration(PresentationSettingId.Zoom)) {
				this.update();
			}
		}));
		this._register(toDisposable(() => this.zoomEntries.forEach(e => e.dispose())));
		this.update();
	}

	private update(): void {
		this.updateZoom();
		const entry = this.getEntry();
		if (!entry) {
			this.entry.clear();
		} else if (this.entry.value) {
			this.entry.value.update(entry);
		} else {
			this.entry.value = this.statusbarService.addEntry(entry, 'status.presentation', StatusbarAlignment.RIGHT, 1000);
		}

		if (this.presentationService.state === PresentationState.Inactive) {
			this.stopEntry.clear();
		} else if (!this.stopEntry.value) {
			const tooltip = localize('presentation.status.stop.tooltip', "Stop the presentation");
			this.stopEntry.value = this.statusbarService.addEntry({
				name: localize('status.presentation.stop', "Stop Presentation"), text: `$(${Codicon.debugStop.id})`, ariaLabel: tooltip, tooltip, command: 'workbench.action.presentation.stop'
			}, 'status.presentation.stop', StatusbarAlignment.RIGHT, 999);
		}
	}

	private updateZoom(): void {
		if (this.configurationService.getValue<boolean>(PresentationSettingId.Enabled) === false) {
			this.zoomEntries.splice(0).forEach(e => e.dispose());
			return;
		}
		const percent = Math.round(getPresentationZoom(this.configurationService) * 100);
		const entry = (command: string, name: string, text: string, tooltip: string) => ({
			id: `status.presentation.${command}`,
			entry: { name, text, ariaLabel: tooltip, tooltip, command: `workbench.action.presentation.${command}` } satisfies IStatusbarEntry
		});
		const entries = [
			entry('zoomOut', localize('status.presentation.zoomOut', "Presentation Zoom Out"), `$(${Codicon.remove.id})`, localize('presentation.status.zoomOut', "Zoom out the presentation")),
			entry('zoomReset', localize('status.presentation.zoom', "Presentation Zoom"), `${percent}%`, localize('presentation.status.zoom', "Zoom of the presentation: {0}%. Click to reset.", percent)),
			entry('zoomIn', localize('status.presentation.zoomIn', "Presentation Zoom In"), `$(${Codicon.add.id})`, localize('presentation.status.zoomIn', "Zoom in the presentation")),
		];
		if (this.zoomEntries.length) {
			entries.forEach(({ entry }, i) => this.zoomEntries[i].update(entry));
		} else {
			this.zoomEntries.push(...entries.map(({ id, entry }, i) => this.statusbarService.addEntry(entry, id, StatusbarAlignment.RIGHT, 998 - i)));
		}
	}

	private getEntry(): IStatusbarEntry | undefined {
		const create = (icon: string, text: string, tooltip: string, command: string, warning = false): IStatusbarEntry => ({
			name: localize('status.presentation', "Presentation Mode"), text: `$(${icon}) ${text}`, ariaLabel: tooltip, tooltip, command: `workbench.action.presentation.${command}`, kind: warning ? 'warning' : undefined
		});
		switch (this.presentationService.state) {
			case PresentationState.Presenting: return create(Codicon.broadcast.id, localize('presentation.status.on', "Presenting"), localize('presentation.status.on.tooltip', "The audience sees this window. Click to pause."), 'pause');
			case PresentationState.Paused: return create(Codicon.debugPause.id, localize('presentation.status.paused', "Paused"), localize('presentation.status.paused.tooltip', "The audience does not see changes. Click to resume."), 'resume', true);
			case PresentationState.WaitingForDisplay: return create(Codicon.debugDisconnect.id, localize('presentation.status.waiting', "No display"), localize('presentation.status.waiting.tooltip', "The presentation display is not connected. Click to select another one."), 'selectDisplay', true);
			default: return this.configurationService.getValue<boolean>(PresentationSettingId.Enabled) === false ? undefined
				: create('presentation-screen', localize('presentation.status.off', "Present"), localize('presentation.status.off.tooltip', "Show this window to the audience on the projector"), 'start');
		}
	}
}

registerWorkbenchContribution2(PresentationStatus.ID, PresentationStatus, WorkbenchPhase.AfterRestored);
