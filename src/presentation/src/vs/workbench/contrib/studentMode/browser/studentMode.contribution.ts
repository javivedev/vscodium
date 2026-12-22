/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { PolicyCategory } from '../../../../base/common/policy.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { Disposable, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { localize, localize2 } from '../../../../nls.js';
import { Categories } from '../../../../platform/action/common/actionCommonCategories.js';
import { Action2, registerAction2 } from '../../../../platform/actions/common/actions.js';
import { ConfigurationTarget, IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { ConfigurationScope, Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../platform/configuration/common/configurationRegistry.js';
import { enforcedConfiguration } from '../../../../platform/configuration/common/enforcedConfiguration.js';
import { ServicesAccessor } from '../../../../platform/instantiation/common/instantiation.js';
import { INotificationService } from '../../../../platform/notification/common/notification.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { IStatusbarEntryAccessor, IStatusbarService, StatusbarAlignment } from '../../../services/statusbar/browser/statusbar.js';
import { computeEnforcedSettings, DEFAULT_BLOCKED_EXTENSIONS, StudentModeSettingId } from '../common/studentMode.js';

const MINIMUM_VERSION = '1.143';

Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'education',
	order: 26,
	title: localize('educationConfiguration', "Student Mode"),
	type: 'object',
	properties: {
		[StudentModeSettingId.Enabled]: {
			type: 'boolean',
			default: false,
			scope: ConfigurationScope.APPLICATION,
			description: localize('studentMode.enabled', "Turns off automatic help while writing code. Git, the terminal, the debugger and syntax highlighting stay available. Tools outside of the editor are not restricted."),
			policy: {
				name: 'StudentMode',
				category: PolicyCategory.Extensions,
				minimumVersion: MINIMUM_VERSION,
				localization: { description: { key: 'studentMode.enabled', value: localize('studentMode.enabled', "Turns off automatic help while writing code. Git, the terminal, the debugger and syntax highlighting stay available. Tools outside of the editor are not restricted.") } }
			}
		},
		[StudentModeSettingId.Autocomplete]: {
			type: 'boolean',
			default: true,
			scope: ConfigurationScope.APPLICATION,
			description: localize('studentMode.disableAutomaticSuggestions', "Controls whether Student Mode turns off suggestions, snippets, parameter hints and inline suggestions that appear without being requested."),
			policy: {
				name: 'StudentModeDisableAutomaticSuggestions',
				category: PolicyCategory.Extensions,
				minimumVersion: MINIMUM_VERSION,
				localization: { description: { key: 'studentMode.disableAutomaticSuggestions', value: localize('studentMode.disableAutomaticSuggestions', "Controls whether Student Mode turns off suggestions, snippets, parameter hints and inline suggestions that appear without being requested.") } }
			}
		},
		[StudentModeSettingId.AI]: {
			type: 'boolean',
			default: true,
			scope: ConfigurationScope.APPLICATION,
			description: localize('studentMode.disableAI', "Controls whether Student Mode turns off AI features and the extensions that provide them."),
			policy: {
				name: 'StudentModeDisableAI',
				category: PolicyCategory.Extensions,
				minimumVersion: MINIMUM_VERSION,
				localization: { description: { key: 'studentMode.disableAI', value: localize('studentMode.disableAI', "Controls whether Student Mode turns off AI features and the extensions that provide them.") } }
			}
		},
		[StudentModeSettingId.BlockedExtensions]: {
			type: 'array',
			items: { type: 'string' },
			default: [...DEFAULT_BLOCKED_EXTENSIONS],
			scope: ConfigurationScope.APPLICATION,
			description: localize('studentMode.blockedExtensions', "Identifiers of the AI extensions that Student Mode does not allow."),
			policy: {
				name: 'StudentModeBlockedExtensions',
				category: PolicyCategory.Extensions,
				minimumVersion: MINIMUM_VERSION,
				localization: { description: { key: 'studentMode.blockedExtensions', value: localize('studentMode.blockedExtensions', "Identifiers of the AI extensions that Student Mode does not allow.") } }
			}
		},
		[StudentModeSettingId.AllowedExtensions]: {
			type: 'object',
			default: {},
			scope: ConfigurationScope.APPLICATION,
			markdownDescription: localize('studentMode.allowedExtensions', "Extensions that can be used in Student Mode, in the format of `#extensions.allowed#`. All other extensions that are not built-in are disabled. When empty, only the blocked extensions are disabled."),
			policy: {
				name: 'StudentModeAllowedExtensions',
				category: PolicyCategory.Extensions,
				minimumVersion: MINIMUM_VERSION,
				localization: { description: { key: 'studentMode.allowedExtensions', value: localize('studentMode.allowedExtensions', "Extensions that can be used in Student Mode, in the format of `#extensions.allowed#`. All other extensions that are not built-in are disabled. When empty, only the blocked extensions are disabled.") } }
			}
		},
	}
});

function isManaged(configurationService: IConfigurationService): boolean {
	return configurationService.inspect(StudentModeSettingId.Enabled).policyValue !== undefined;
}

class StudentModeContribution extends Disposable implements IWorkbenchContribution {

	static readonly ID = 'workbench.contrib.studentMode';

	private readonly entry = this._register(new MutableDisposable<IStatusbarEntryAccessor>());

	constructor(
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@IStatusbarService private readonly statusbarService: IStatusbarService,
	) {
		super();
		this._register(configurationService.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration('education.studentMode')) {
				this.update();
			}
		}));
		this._register(toDisposable(() => enforcedConfiguration.set(new Map())));
		this.update();
	}

	private update(): void {
		const enabled = this.configurationService.getValue<boolean>(StudentModeSettingId.Enabled) === true;
		enforcedConfiguration.set(computeEnforcedSettings({
			enabled,
			disableAutomaticSuggestions: this.configurationService.getValue<boolean>(StudentModeSettingId.Autocomplete) !== false,
			disableAI: this.configurationService.getValue<boolean>(StudentModeSettingId.AI) !== false,
			blockedExtensions: this.configurationService.getValue<string[]>(StudentModeSettingId.BlockedExtensions) ?? [],
			allowedExtensions: this.configurationService.getValue<Record<string, unknown>>(StudentModeSettingId.AllowedExtensions) ?? {},
		}));

		if (!enabled) {
			this.entry.clear();
			return;
		}
		const tooltip = isManaged(this.configurationService)
			? localize('studentMode.managed', "Student Mode is managed by your organization")
			: localize('studentMode.on', "Student Mode is on. Automatic suggestions and AI features are turned off.");
		const entry = { name: localize('studentMode', "Student Mode"), text: `$(${Codicon.mortarBoard.id}) ${localize('studentMode', "Student Mode")}`, ariaLabel: tooltip, tooltip };
		if (this.entry.value) {
			this.entry.value.update(entry);
		} else {
			this.entry.value = this.statusbarService.addEntry(entry, 'status.studentMode', StatusbarAlignment.RIGHT, 999);
		}
	}
}

registerWorkbenchContribution2(StudentModeContribution.ID, StudentModeContribution, WorkbenchPhase.BlockStartup);

registerAction2(class extends Action2 {
	constructor() {
		super({
			id: 'workbench.action.toggleStudentMode',
			title: localize2('studentMode.toggle', "Toggle Student Mode"),
			category: Categories.Preferences,
			f1: true,
		});
	}
	override async run(accessor: ServicesAccessor): Promise<void> {
		const configurationService = accessor.get(IConfigurationService);
		if (isManaged(configurationService)) {
			accessor.get(INotificationService).info(localize('studentMode.managed', "Student Mode is managed by your organization"));
			return;
		}
		await configurationService.updateValue(StudentModeSettingId.Enabled, !configurationService.getValue<boolean>(StudentModeSettingId.Enabled), ConfigurationTarget.USER);
	}
});
