/*---------------------------------------------------------------------------------------------
 *  Copyright (c) VSCodium Presentation Mode contributors. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/** A node of the document in a web view. Scripts and event handlers are never included. */
export interface IWebviewSnapshotNode {
	readonly id: number;
	/** Contents of a text node. */
	readonly text?: string;
	/** Name of an element. */
	readonly name?: string;
	readonly namespace?: string;
	readonly attributes?: readonly (readonly [string, string])[];
	readonly children?: readonly IWebviewSnapshotNode[];
	readonly shadow?: IWebviewSnapshotShadow;
	/** Rules of a style element that were added with script. */
	readonly css?: string;
	readonly state?: IWebviewSnapshotState;
}

export interface IWebviewSnapshotShadow {
	readonly id: number;
	readonly children: readonly IWebviewSnapshotNode[];
}

/** State of an element that is not part of its attributes. */
export interface IWebviewSnapshotState {
	readonly value?: string;
	readonly checked?: boolean;
	readonly canvas?: string;
	readonly scroll?: readonly [number, number];
}

export interface IWebviewSnapshotChange {
	readonly id: number;
	readonly text?: string;
	readonly attributes?: readonly (readonly [string, string])[];
	/** Known nodes are referenced by their id. */
	readonly children?: readonly (number | IWebviewSnapshotNode)[];
	readonly css?: string;
	readonly state?: IWebviewSnapshotState;
	/** A shadow root that was attached to a known element. */
	readonly shadow?: IWebviewSnapshotShadow;
}

export interface IWebviewSnapshot {
	/** The whole document. Otherwise only `changes` since the previous snapshot are included. */
	readonly root?: IWebviewSnapshotNode;
	readonly changes: readonly IWebviewSnapshotChange[];
	readonly removed: readonly number[];
	readonly adoptedStyles?: string;
	/** Position and largest possible position of the document. */
	readonly scroll: readonly [number, number, number, number];
}
