/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { DisposableStore } from '../../../../../base/common/lifecycle.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { Extensions, IConfigurationRegistry } from '../../../../../platform/configuration/common/configurationRegistry.js';
import { DefaultConfiguration, PolicyConfiguration } from '../../../../../platform/configuration/common/configurations.js';
import { enforcedConfiguration } from '../../../../../platform/configuration/common/enforcedConfiguration.js';
import { NullLogService } from '../../../../../platform/log/common/log.js';
import { AbstractPolicyService, IPolicyService } from '../../../../../platform/policy/common/policy.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { computeEnforcedSettings, IStudentModeOptions } from '../../common/studentMode.js';

const options: IStudentModeOptions = { enabled: true, disableAutomaticSuggestions: true, disableAI: true, blockedExtensions: ['Some.AI'], allowedExtensions: {} };

suite('Student Mode', () => {

	const store = new DisposableStore();
	teardown(() => {
		enforcedConfiguration.set(new Map());
		store.clear();
	});
	ensureNoDisposablesAreLeakedInTestSuite();

	test('does nothing when it is off', () => {
		assert.strictEqual(computeEnforcedSettings({ ...options, enabled: false }).size, 0);
	});

	test('turns off suggestions and AI', () => {
		const settings = computeEnforcedSettings(options);
		assert.deepStrictEqual(settings.get('editor.quickSuggestions'), { other: 'off', comments: 'off', strings: 'off' });
		assert.strictEqual(settings.get('editor.inlineSuggest.enabled'), false);
		assert.strictEqual(settings.get('chat.disableAIFeatures'), true);
		assert.deepStrictEqual(settings.get('extensions.allowed'), { '*': true, 'some.ai': false });
	});

	test('list of allowed extensions', () => {
		const settings = computeEnforcedSettings({ ...options, allowedExtensions: { 'ms-python.Python': true, 'some.ai': true } });
		assert.deepStrictEqual(settings.get('extensions.allowed'), { 'ms-python.python': true, 'some.ai': false });
	});

	test('parts can be configured', () => {
		const settings = computeEnforcedSettings({ ...options, disableAutomaticSuggestions: false, disableAI: false });
		assert.strictEqual(settings.size, 0);
	});

	test('enforced values win over settings and lose against policies', async () => {
		class TestPolicyService extends AbstractPolicyService implements IPolicyService {
			protected async _updatePolicyDefinitions(): Promise<void> {
				this.policies.set('TestStudentPolicy', 'fromPolicy');
			}
		}
		const registry = Registry.as<IConfigurationRegistry>(Extensions.Configuration);
		const node = {
			id: 'studentModeTest', type: 'object' as const, properties: {
				'studentModeTest.plain': { type: 'string' as const, default: 'default' },
				'studentModeTest.managed': { type: 'string' as const, default: 'default', policy: { name: 'TestStudentPolicy', category: 'Extensions' as never, minimumVersion: '1.0' as const, localization: { description: { key: '', value: '' } } } },
			}
		};
		registry.registerConfiguration(node);
		try {
			const defaults = store.add(new DefaultConfiguration(new NullLogService()));
			await defaults.initialize();
			const configuration = store.add(new PolicyConfiguration(defaults, store.add(new TestPolicyService()), new NullLogService()));
			await configuration.initialize();

			enforcedConfiguration.set(new Map([['studentModeTest.plain', 'enforced'], ['studentModeTest.managed', 'enforced']]));
			assert.strictEqual(configuration.configurationModel.getValue('studentModeTest.plain'), 'enforced');
			assert.strictEqual(configuration.configurationModel.getValue('studentModeTest.managed'), 'fromPolicy');

			enforcedConfiguration.set(new Map());
			assert.strictEqual(configuration.configurationModel.getValue('studentModeTest.plain'), undefined);
		} finally {
			registry.deregisterConfigurations([node]);
		}
	});
});
