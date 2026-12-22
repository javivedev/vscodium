/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Emitter, Event } from '../../../base/common/event.js';
import { IDisposable, toDisposable } from '../../../base/common/lifecycle.js';
import { Range } from '../core/range.js';
import { DocumentRangeSemanticTokensProvider, DocumentSemanticTokensProvider } from '../languages.js';
import { ITextModel } from '../model.js';
import { SparseMultilineTokens } from '../tokens/sparseMultilineTokens.js';
import { SemanticTokensProviderStyling } from './semanticTokensProviderStyling.js';

/**
 * Receives a second copy of the semantic tokens of a model, styled with another color theme.
 * No additional request is sent to the language server.
 */
export interface IAlternateSemanticTokensSink {
	getStyling(provider: DocumentSemanticTokensProvider | DocumentRangeSemanticTokensProvider): SemanticTokensProviderStyling;
	setSemanticTokens(model: ITextModel, tokens: SparseMultilineTokens[]): void;
	setPartialSemanticTokens(model: ITextModel, range: Range, tokens: SparseMultilineTokens[]): void;
}

class AlternateSemanticTokens {

	private readonly _onDidRequestRefresh = new Emitter<void>();
	/** Fired when tokens have to be computed again because a sink needs them. */
	readonly onDidRequestRefresh: Event<void> = this._onDidRequestRefresh.event;

	private _sink: IAlternateSemanticTokensSink | undefined;
	get sink(): IAlternateSemanticTokensSink | undefined { return this._sink; }

	register(sink: IAlternateSemanticTokensSink): IDisposable {
		this._sink = sink;
		this._onDidRequestRefresh.fire();
		return toDisposable(() => {
			if (this._sink === sink) {
				this._sink = undefined;
			}
		});
	}

	requestRefresh(): void {
		this._onDidRequestRefresh.fire();
	}
}

export const alternateSemanticTokens = new AlternateSemanticTokens();
