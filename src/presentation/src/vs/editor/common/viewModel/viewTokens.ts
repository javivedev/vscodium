/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Event } from '../../../base/common/event.js';
import { IRange } from '../core/range.js';
import { EndOfLinePreference, ITextModel } from '../model.js';
import { IModelContentChangedEvent, IModelTokensChangedEvent } from '../textModelEvents.js';
import { LineTokens } from '../tokens/lineTokens.js';
import { MinimapTokensColorTracker } from './minimapTokensColorTracker.js';
import { ISimpleModel } from './modelLineProjection.js';

/**
 * Tokens used to paint a view instead of the ones stored in the text model.
 *
 * Tokens in a text model carry color ids of the active theme. This allows two editors to
 * show the very same text model using two different color themes.
 */
export interface IViewTokens {
	readonly onDidChangeTokens: Event<IModelTokensChangedEvent>;
	getLineTokens(lineNumber: number): LineTokens;
	/** Called by every view of the model, before it uses the changed lines. */
	acceptContentChange(e: IModelContentChangedEvent): void;
	/** Colors of the tokens for parts that are painted on a canvas. */
	readonly tokensColorTracker: MinimapTokensColorTracker;
}

/**
 * Presents a text model whose tokens come from {@link IViewTokens}.
 */
export class ViewTokensModel implements ISimpleModel {

	constructor(
		private readonly _model: ITextModel,
		readonly tokenization: IViewTokens,
	) { }

	getLineContent(lineNumber: number): string { return this._model.getLineContent(lineNumber); }
	getLineLength(lineNumber: number): number { return this._model.getLineLength(lineNumber); }
	getLineMinColumn(lineNumber: number): number { return this._model.getLineMinColumn(lineNumber); }
	getLineMaxColumn(lineNumber: number): number { return this._model.getLineMaxColumn(lineNumber); }
	getValueInRange(range: IRange, eol?: EndOfLinePreference): string { return this._model.getValueInRange(range, eol); }
}
