/*
	Gives each node a position: the children are in a row below their parent, in the order that
	IsAuthorized does the checks, and the parent is above the center of its children.
	Each root starts a new tree below the last one.
*/

(function (root, factory) {
	"use strict";
	if (typeof module === "object" && module.exports) {
		module.exports = factory();
	} else {
		root.GraphLayout = factory();
	}
})(typeof self !== "undefined" ? self : this, function () {
	"use strict";

	const GAP_X = 28;
	const GAP_Y = 84;
	const GAP_TREE = 120;

	/**
	 * @param nodes [{ id, outputs }]. Each parent is before its children.
	 * @param sizeOf Function (node) that returns { width, height }
	 * @returns Map of node ID to { x, y, width, height }
	 */
	function layout(nodes, sizeOf) {
		const byId = new Map(nodes.map((node) => [node.id, node]));
		const childIds = new Set(nodes.flatMap((node) => node.outputs));
		const boxes = new Map();
		const treeWidths = new Map();

		const rowWidth = (node) => node.outputs.reduce((sum, id) => sum + treeWidths.get(id), 0)
			+ GAP_X * Math.max(0, node.outputs.length - 1);

		for (const node of nodes.slice().reverse()) {
			const size = sizeOf(node);
			boxes.set(node.id, { x: 0, y: 0, width: size.width, height: size.height });
			treeWidths.set(node.id, Math.max(size.width, rowWidth(node)));
		}

		// Places a node and its children in the space from left, and returns the lowest position
		function place(node, left, top) {
			const box = boxes.get(node.id);
			const width = treeWidths.get(node.id);
			box.y = top;
			box.x = left + (width - box.width) / 2;
			let bottom = top + box.height;
			let x = left + (width - rowWidth(node)) / 2;
			for (const id of node.outputs) {
				bottom = Math.max(bottom, place(byId.get(id), x, top + box.height + GAP_Y));
				x += treeWidths.get(id) + GAP_X;
			}
			return bottom;
		}

		let top = 0;
		for (const node of nodes) {
			if (!childIds.has(node.id)) {
				top = place(node, 0, top) + GAP_TREE;
			}
		}
		return boxes;
	}

	return { layout: layout };
});
