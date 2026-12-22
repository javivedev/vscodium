/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Emitter } from '../../../../base/common/event.js';
import { Color } from '../../../../base/common/color.js';
import { Disposable, DisposableMap, DisposableStore, IDisposable, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { countEOL } from '../../../../editor/common/core/misc/eolCounter.js';
import { CharCode } from '../../../../base/common/charCode.js';
import { Range } from '../../../../editor/common/core/range.js';
import { DocumentRangeSemanticTokensProvider, DocumentSemanticTokensProvider, ITokenizationSupport } from '../../../../editor/common/languages.js';
import { TokenizationRegistry as TokenizationRegistryImpl } from '../../../../editor/common/tokenizationRegistry.js';
import { MinimapTokensColorTracker } from '../../../../editor/common/viewModel/minimapTokensColorTracker.js';
import { ILanguageService } from '../../../../editor/common/languages/language.js';
import { generateTokensCSSForColorMap } from '../../../../editor/common/languages/supports/tokenization.js';
import { IAttachedView, ITextModel } from '../../../../editor/common/model.js';
import { TextModel } from '../../../../editor/common/model/textModel.js';
import { AttachedViews } from '../../../../editor/common/model/tokens/abstractSyntaxTokenBackend.js';
import { TokenizerSyntaxTokenBackend } from '../../../../editor/common/model/tokens/tokenizerSyntaxTokenBackend.js';
import { alternateSemanticTokens, IAlternateSemanticTokensSink } from '../../../../editor/common/services/alternateSemanticTokens.js';
import { SemanticTokensProviderStyling } from '../../../../editor/common/services/semanticTokensProviderStyling.js';
import { IModelContentChangedEvent, IModelTokensChangedEvent } from '../../../../editor/common/textModelEvents.js';
import { LineTokens } from '../../../../editor/common/tokens/lineTokens.js';
import { SparseMultilineTokens } from '../../../../editor/common/tokens/sparseMultilineTokens.js';
import { SparseTokensStore } from '../../../../editor/common/tokens/sparseTokensStore.js';
import { IViewTokens } from '../../../../editor/common/viewModel/viewTokens.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IEnvironmentService } from '../../../../platform/environment/common/environment.js';
import { IExtensionResourceLoaderService } from '../../../../platform/extensionResourceLoader/common/extensionResourceLoader.js';
import { ILogService } from '../../../../platform/log/common/log.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { getColorRegistry } from '../../../../platform/theme/common/colorRegistry.js';
import { ColorScheme } from '../../../../platform/theme/common/theme.js';
import { Extensions as ThemingExtensions, IColorTheme, IFileIconTheme, IProductIconTheme, IThemeService, IThemingRegistry } from '../../../../platform/theme/common/themeService.js';
import { generateColorThemeCSS } from '../../../services/themes/browser/colorThemeCss.js';
import { ColorThemeData } from '../../../services/themes/common/colorThemeData.js';
import { IWorkbenchColorTheme, IWorkbenchThemeService, migrateThemeSettingsId } from '../../../services/themes/common/workbenchThemeService.js';
import { ITextMateTokenizationService, IThemedTokenizationRegistry } from '../../../services/textMate/browser/textMateTokenizationFeature.js';
import { PresentationSettingId } from '../common/presentation.js';

export const PRESENTATION_ROOT_CLASS = 'presentation-root';

/**
 * Tokens of a text model painted with the theme of the presentation. The text itself is
 * never copied.
 */
class PresentationTokens extends Disposable implements Omit<IViewTokens, 'tokensColorTracker'> {

	private readonly _onDidChangeTokens = this._register(new Emitter<IModelTokensChangedEvent>());
	readonly onDidChangeTokens = this._onDidChangeTokens.event;

	private readonly attachedViews = this._register(new AttachedViews());
	private readonly view: IAttachedView = this.attachedViews.attachView();
	private readonly backend = this._register(new MutableDisposable<TokenizerSyntaxTokenBackend>());
	private readonly backendListeners = this._register(new DisposableStore());
	private readonly semanticTokens: SparseTokensStore;

	constructor(
		readonly model: ITextModel,
		tokenization: IThemedTokenizationRegistry,
		private readonly languageService: ILanguageService,
	) {
		super();

		this.semanticTokens = new SparseTokensStore(languageService.languageIdCodec);
		this.setTokenization(tokenization);

		this._register(model.onDidChangeLanguage(() => {
			this.semanticTokens.flush();
			void this.resolveLanguage();
			this.backend.value?.todo_resetTokenization();
		}));
		this._register(model.onDidChangeTokens(() => {
			// tokens of the model are cleared when semantic highlighting is turned off
			if (!this.semanticTokens.isEmpty() && !model.tokenization.hasSomeSemanticTokens()) {
				this.semanticTokens.flush();
				this.fireAll();
			}
		}));
	}

	private acceptedVersion = 0;

	acceptContentChange(e: IModelContentChangedEvent): void {
		if (e.versionId === this.acceptedVersion) {
			return; // several editors show this model
		}
		this.acceptedVersion = e.versionId;
		if (e.isFlush) {
			this.semanticTokens.flush();
		} else if (!e.isEolChange) {
			for (const c of e.changes) {
				const [eolCount, firstLineLength, lastLineLength] = countEOL(c.text);
				this.semanticTokens.acceptEdit(c.range, eolCount, firstLineLength, lastLineLength, c.text.length > 0 ? c.text.charCodeAt(0) : CharCode.Null);
			}
		}
		const backend = this.backend.value;
		if (!backend) {
			return;
		}
		backend.handleDidChangeContent(e);
		if (e.isFlush) {
			this.fireAll();
			return;
		}
		for (const c of e.changes) {
			const lastLine = Math.min(this.model.getLineCount(), c.range.startLineNumber + countEOL(c.text)[0]);
			backend.tokenizeIfCheap(lastLine);
		}
	}

	private tokenization!: IThemedTokenizationRegistry;

	setTokenization(tokenization: IThemedTokenizationRegistry): void {
		this.tokenization = tokenization;
		this.semanticTokens.flush();
		this.backendListeners.clear();
		const backend = this.backend.value = new TokenizerSyntaxTokenBackend(this.languageService.languageIdCodec, this.model as TextModel, () => this.model.getLanguageId(), this.attachedViews, tokenization.registry);
		this.backendListeners.add(backend.onDidChangeTokens(e => this._onDidChangeTokens.fire(e)));
		void this.resolveLanguage();
		this.fireAll();
	}

	private async resolveLanguage(): Promise<void> {
		await this.tokenization.registry.getOrCreate(this.model.getLanguageId());
	}

	private fireAll(semanticTokensApplied = false): void {
		if (!this.model.isDisposed()) {
			this._onDidChangeTokens.fire({ semanticTokensApplied, ranges: [{ fromLineNumber: 1, toLineNumber: this.model.getLineCount() }] });
		}
	}

	setVisibleRanges(ranges: readonly Range[]): void {
		this.view.setVisibleLines(ranges.map(r => ({ startLineNumber: r.startLineNumber, endLineNumber: r.endLineNumber })), true);
	}

	setSemanticTokens(tokens: SparseMultilineTokens[]): void {
		this.semanticTokens.set(tokens, true, this.model);
		this.fireAll(true);
	}

	setPartialSemanticTokens(range: Range, tokens: SparseMultilineTokens[]): void {
		if (!this.semanticTokens.isComplete()) {
			this.semanticTokens.setPartial(range, tokens);
			this.fireAll(true);
		}
	}

	getLineTokens(lineNumber: number): LineTokens {
		return this.semanticTokens.addSparseTokens(lineNumber, this.backend.value!.getLineTokens(lineNumber));
	}
}

interface IPresentationTokensHandle extends IViewTokens, IDisposable {
	setVisibleRanges(ranges: readonly Range[]): void;
}

/**
 * The color theme of the presentation window. Implements the theme service so that original
 * components can be created with it, without touching the theme of the user.
 */
export class PresentationTheme extends Disposable implements IThemeService, IAlternateSemanticTokensSink {

	declare readonly _serviceBrand: undefined;

	private readonly _onDidColorThemeChange = this._register(new Emitter<IColorTheme>());
	readonly onDidColorThemeChange = this._onDidColorThemeChange.event;
	get onDidFileIconThemeChange() { return this.workbenchThemeService.onDidFileIconThemeChange; }
	get onDidProductIconThemeChange() { return this.workbenchThemeService.onDidProductIconThemeChange; }

	private theme!: ColorThemeData;
	private readonly colors = new TokenizationRegistryImpl<ITokenizationSupport>();
	private readonly tokensColorTracker = this._register(new MinimapTokensColorTracker(this.colors));
	private readonly tokenization = this._register(new MutableDisposable<IThemedTokenizationRegistry>());
	private readonly tokens = this._register(new DisposableMap<ITextModel, PresentationTokens>());
	private readonly tokenUsers = new Map<ITextModel, number>();
	private stylings = new WeakMap<object, SemanticTokensProviderStyling>();
	private inlineColors = new Map<string, string>();
	private sourceColors: Map<string, string[]> | undefined;
	private tokenClasses: Map<string, string> | undefined;

	constructor(
		@IWorkbenchThemeService private readonly workbenchThemeService: IWorkbenchThemeService,
		@ITextMateTokenizationService private readonly textMateService: ITextMateTokenizationService,
		@IExtensionResourceLoaderService private readonly extensionResourceLoaderService: IExtensionResourceLoaderService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@IEnvironmentService private readonly environmentService: IEnvironmentService,
		@ILanguageService private readonly languageService: ILanguageService,
		@ILogService private readonly logService: ILogService,
	) {
		super();

		this._register(workbenchThemeService.onDidColorThemeChange(() => {
			this.clearSourceCaches();
			this._onDidColorThemeChange.fire(this.theme);
		}));
		this._register(textMateService.onDidChangeGrammars(() => this.updateTokenization()));
	}

	/** Must be called before anything else. */
	async initialize(): Promise<void> {
		await this.load();
		this._register(alternateSemanticTokens.register(this));
		this._register(this.configurationService.onDidChangeConfiguration(async e => {
			if (e.affectsConfiguration(PresentationSettingId.Theme)) {
				await this.load();
				this._onDidColorThemeChange.fire(this.theme);
				alternateSemanticTokens.requestRefresh();
			}
		}));
	}

	private async load(): Promise<void> {
		const wanted = migrateThemeSettingsId(this.configurationService.getValue<string>(PresentationSettingId.Theme));
		const themes = await this.workbenchThemeService.getColorThemes();
		const found = themes.find(t => t.settingsId === wanted)
			?? themes.find(t => t.label === wanted)
			?? themes.find(t => t.type === ColorScheme.LIGHT);
		if (!(found instanceof ColorThemeData)) {
			throw new Error(`Color theme '${wanted}' is not available`);
		}
		await found.ensureLoaded(this.extensionResourceLoaderService);

		this.theme = found;
		this.colors.setColorMap(toColorMap(found));
		this.stylings = new WeakMap();
		this.clearSourceCaches();
		await this.updateTokenization();
	}

	private async updateTokenization(): Promise<void> {
		if (!this.theme) {
			return;
		}
		try {
			const tokenization = await this.textMateService.createThemedTokenizationRegistry(this.theme);
			if (this._store.isDisposed) {
				tokenization.dispose();
				return;
			}
			for (const [, tokens] of this.tokens) {
				tokens.setTokenization(tokenization);
			}
			this.tokenization.value = tokenization;
		} catch (error) {
			this.logService.error('[presentation] cannot create grammars', error);
		}
	}

	private clearSourceCaches(): void {
		this.inlineColors.clear();
		this.sourceColors = undefined;
		this.tokenClasses = undefined;
	}

	//#region IThemeService

	getColorTheme(): IColorTheme { return this.theme; }
	getFileIconTheme(): IFileIconTheme { return this.workbenchThemeService.getFileIconTheme(); }
	getProductIconTheme(): IProductIconTheme { return this.workbenchThemeService.getProductIconTheme(); }

	//#endregion

	//#region CSS

	get classNames(): string[] { return this.theme.id.split(' '); }

	getStyles(): string {
		const participants = Registry.as<IThemingRegistry>(ThemingExtensions.ThemingContribution).getThemingParticipants();
		return [
			generateColorThemeCSS(this.theme, '.monaco-workbench', participants, this.environmentService).code,
			this.getTokenStyles(),
		].join('\n');
	}

	getTokenStyles(): string {
		return generateTokensCSSForColorMap(toColorMap(this.theme));
	}

	/**
	 * Components of the workbench write some colors directly to elements. Finds the color
	 * that the same component would use with the theme of the presentation.
	 */
	translateColor(value: string, property: string, area: string): string {
		const key = `${area}|${property}|${value}`;
		let result = this.inlineColors.get(key);
		if (result === undefined) {
			result = this.computeColor(value, property, area);
			this.inlineColors.set(key, result);
		}
		return result;
	}

	private computeColor(value: string, property: string, area: string): string {
		const hex = value.startsWith('#') ? Color.Format.CSS.parseHex(value) : null;
		const candidates = this.getSourceColors().get(hex ? toCSS(hex) : value.replace(/\s/g, ''));
		if (!candidates) {
			return value;
		}
		const kind = /background/i.test(property) ? /background$/i : /border|outline/i.test(property) ? /border|outline|separator/i : /foreground$/i;
		const ofKind = candidates.filter(id => kind.test(id));
		const id = ofKind.find(id => id.startsWith(area)) ?? ofKind[0] ?? candidates[0];
		return this.theme.getColor(id, true)?.toString() ?? value;
	}

	private getSourceColors(): Map<string, string[]> {
		if (!this.sourceColors) {
			this.sourceColors = new Map();
			const source = this.workbenchThemeService.getColorTheme();
			for (const { id } of getColorRegistry().getColors()) {
				const color = source.getColor(id, true);
				if (color) {
					const css = toCSS(color);
					const ids = this.sourceColors.get(css);
					if (ids) {
						ids.push(id);
					} else {
						this.sourceColors.set(css, [id]);
					}
				}
			}
		}
		return this.sourceColors;
	}

	/** Maps the class of a token colored with the theme of the user, such as `mtk12`. */
	translateTokenClass(className: string): string {
		if (!this.tokenClasses) {
			this.tokenClasses = new Map();
			const source = this.workbenchThemeService.getColorTheme() as IWorkbenchColorTheme;
			const sourceMap = source.tokenColorMap.map(c => c?.toUpperCase());
			const targetMap = this.theme.tokenColorMap.map(c => c?.toUpperCase());
			for (const rule of source.tokenColors) {
				const foreground = rule.settings.foreground && Color.Format.CSS.parseHex(rule.settings.foreground);
				if (!foreground || !rule.scope) {
					continue;
				}
				const sourceIndex = sourceMap.indexOf(Color.Format.CSS.formatHexA(foreground, true).toUpperCase());
				if (sourceIndex < 1 || this.tokenClasses.has(`mtk${sourceIndex}`)) {
					continue;
				}
				const scopes = Array.isArray(rule.scope) ? rule.scope : rule.scope.split(',');
				const style = this.theme.resolveScopes(scopes.map(s => s.trim().split(' ')));
				const targetIndex = style?.foreground ? targetMap.indexOf(Color.Format.CSS.formatHexA(style.foreground, true).toUpperCase()) : -1;
				if (targetIndex > 0) {
					this.tokenClasses.set(`mtk${sourceIndex}`, `mtk${targetIndex}`);
				}
			}
		}
		return this.tokenClasses.get(className) ?? 'mtk1';
	}

	//#endregion

	//#region Tokens

	/** Editors that show the same model share the tokens. */
	createTokens(model: ITextModel): IPresentationTokensHandle {
		let tokens = this.tokens.get(model);
		if (!tokens) {
			tokens = new PresentationTokens(model, this.tokenization.value!, this.languageService);
			this.tokens.set(model, tokens);
			alternateSemanticTokens.requestRefresh();
		}
		this.tokenUsers.set(model, (this.tokenUsers.get(model) ?? 0) + 1);

		const release = toDisposable(() => {
			const users = (this.tokenUsers.get(model) ?? 1) - 1;
			if (users > 0) {
				this.tokenUsers.set(model, users);
			} else {
				this.tokenUsers.delete(model);
				this.tokens.deleteAndDispose(model);
			}
		});
		return {
			onDidChangeTokens: tokens.onDidChangeTokens,
			tokensColorTracker: this.tokensColorTracker,
			acceptContentChange: e => tokens.acceptContentChange(e),
			getLineTokens: line => tokens.getLineTokens(line),
			setVisibleRanges: ranges => tokens.setVisibleRanges(ranges),
			dispose: () => release.dispose()
		};
	}

	setVisibleRanges(model: ITextModel, ranges: readonly Range[]): void {
		this.tokens.get(model)?.setVisibleRanges(ranges);
	}

	getStyling(provider: DocumentSemanticTokensProvider | DocumentRangeSemanticTokensProvider): SemanticTokensProviderStyling {
		let styling = this.stylings.get(provider);
		if (!styling) {
			styling = new SemanticTokensProviderStyling(provider.getLegend(), this, this.languageService, this.logService);
			this.stylings.set(provider, styling);
		}
		return styling;
	}

	setSemanticTokens(model: ITextModel, tokens: SparseMultilineTokens[]): void {
		this.tokens.get(model)?.setSemanticTokens(tokens);
	}

	setPartialSemanticTokens(model: ITextModel, range: Range, tokens: SparseMultilineTokens[]): void {
		this.tokens.get(model)?.setPartialSemanticTokens(range, tokens);
	}

	//#endregion
}

function toCSS({ rgba: { r, g, b, a } }: Color): string {
	return a === 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`;
}

function toColorMap(theme: IWorkbenchColorTheme): Color[] {
	return theme.tokenColorMap.map(c => c ? Color.fromHex(c) : Color.black);
}
