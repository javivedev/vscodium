/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Emitter, Event } from '../../../base/common/event.js';

/**
 * Values that have precedence over every settings file, including language specific settings
 * and workspaces. Policies of an administrator still win over them.
 */
export interface IEnforcedConfiguration {
	readonly values: ReadonlyMap<string, unknown>;
	/** Fires with the keys that have a different value than before. */
	readonly onDidChange: Event<readonly string[]>;
	set(values: ReadonlyMap<string, unknown>): void;
}

class EnforcedConfiguration implements IEnforcedConfiguration {

	private readonly _onDidChange = new Emitter<readonly string[]>();
	readonly onDidChange = this._onDidChange.event;

	private _values: ReadonlyMap<string, unknown> = new Map();
	get values(): ReadonlyMap<string, unknown> { return this._values; }

	set(values: ReadonlyMap<string, unknown>): void {
		const keys = new Set([...this._values.keys(), ...values.keys()]);
		const changed = [...keys].filter(key => JSON.stringify(this._values.get(key)) !== JSON.stringify(values.get(key)));
		this._values = values;
		if (changed.length) {
			this._onDidChange.fire(changed);
		}
	}
}

/** One instance per window, the configuration service is created before contributions. */
export const enforcedConfiguration: IEnforcedConfiguration = new EnforcedConfiguration();
