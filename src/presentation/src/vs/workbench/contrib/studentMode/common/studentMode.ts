/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export const enum StudentModeSettingId {
	Enabled = 'education.studentMode.enabled',
	Autocomplete = 'education.studentMode.disableAutomaticSuggestions',
	AI = 'education.studentMode.disableAI',
	BlockedExtensions = 'education.studentMode.blockedExtensions',
	AllowedExtensions = 'education.studentMode.allowedExtensions',
}

export interface IStudentModeOptions {
	readonly enabled: boolean;
	readonly disableAutomaticSuggestions: boolean;
	readonly disableAI: boolean;
	readonly blockedExtensions: readonly string[];
	/** Same format as `extensions.allowed`. Empty when every extension is allowed. */
	readonly allowedExtensions: Readonly<Record<string, unknown>>;
}

/** Extensions whose main purpose is to generate code. */
export const DEFAULT_BLOCKED_EXTENSIONS: readonly string[] = [
	'amazonwebservices.amazon-q-vscode',
	'anthropic.claude-code',
	'augment.vscode-augment',
	'blackboxapp.blackbox',
	'codeium.codeium',
	'continue.continue',
	'github.copilot',
	'github.copilot-chat',
	'google.geminicodeassist',
	'kilocode.kilo-code',
	'openai.chatgpt',
	'rooveterinaryinc.roo-cline',
	'saoudrizwan.claude-dev',
	'sourcegraph.amp',
	'sourcegraph.cody-ai',
	'supermaven.supermaven',
	'tabbyml.vscode-tabby',
	'tabnine.tabnine-vscode',
];

/** Settings that Student Mode enforces. Suggestions can still be requested with the keyboard. */
export function computeEnforcedSettings(options: IStudentModeOptions): Map<string, unknown> {
	const result = new Map<string, unknown>();
	if (!options.enabled) {
		return result;
	}

	if (options.disableAutomaticSuggestions) {
		result.set('editor.quickSuggestions', { other: 'off', comments: 'off', strings: 'off' });
		result.set('editor.suggestOnTriggerCharacters', false);
		result.set('editor.wordBasedSuggestions', 'off');
		result.set('editor.snippetSuggestions', 'none');
		result.set('editor.suggest.showSnippets', false);
		result.set('editor.tabCompletion', 'off');
		result.set('editor.parameterHints.enabled', false);
		result.set('editor.inlineSuggest.enabled', false);
		result.set('emmet.showExpandedAbbreviation', 'never');
		result.set('terminal.integrated.suggest.enabled', false);
	}

	if (options.disableAI) {
		result.set('editor.inlineSuggest.enabled', false);
		result.set('chat.disableAIFeatures', true);
	}

	const allowed: Record<string, unknown> = {};
	const allowList = Object.entries(options.allowedExtensions);
	if (allowList.length) {
		for (const [id, value] of allowList) {
			allowed[id.toLowerCase()] = value;
		}
	} else {
		allowed['*'] = true;
	}
	if (options.disableAI) {
		for (const id of options.blockedExtensions) {
			allowed[id.toLowerCase()] = false;
		}
	}
	if (allowList.length || Object.keys(allowed).length > 1) {
		result.set('extensions.allowed', allowed);
	}
	return result;
}
