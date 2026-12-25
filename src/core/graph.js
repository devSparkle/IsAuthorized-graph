/*
	Changes permissions (see model.js) into the nodes that the editor draws. The editor knows
	nothing about permissions: all text, icons and categories come from here.
*/

const TEXT_MAX = 120;

const CATALOG = {
	any: {
		title: "Any Of",
		category: "Composite",
		icon: "list-selection",
		description: "Passes if one of its children passes. IsAuthorized does the checks from left to right, and stops at the first one that passes. An empty list never passes."
	},
	all: {
		title: "All Of",
		category: "Composite",
		icon: "check-all",
		description: "Passes if all of its children pass (RequireAll). IsAuthorized does the checks from left to right, and stops at the first one that fails. An empty list always passes."
	},
	unknown: {
		title: "Any Or All Of",
		category: "Composite",
		icon: "question",
		description: "The source calculates RequireAll at run time, so the graph cannot show if one child or all children must pass."
	},
	not: {
		title: "Not",
		category: "Decorator",
		icon: "arrow-swap",
		description: "Inverts the result of its check. This is the \"!\" at the start of a check."
	},
	custom: {
		title: "Custom Function",
		category: "Leaf",
		icon: "symbol-method",
		description: "Passes if this function in the source returns true."
	},
	dynamic: {
		title: "Run-Time Value",
		category: "Dynamic",
		icon: "code",
		description: "The source makes this permission at run time, so the graph cannot show its contents."
	},
	invalid: {
		title: "Invalid Value",
		category: "Dynamic",
		icon: "error",
		description: "This value is not a permission."
	},
	root: {
		title: "Root",
		category: "Root",
		icon: "debug-start",
		description: "The start of a permission. A file can contain more than one."
	}
};

function shorten(text) {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > TEXT_MAX ? line.slice(0, TEXT_MAX - 1) + "…" : line;
}

function groupSubtitle(node) {
	if (node.children.length > 0 || node.mode === "unknown") {
		return node.mode === "all" ? "RequireAll" : "Permission list";
	}
	return node.mode === "all" ? "Empty: allows everyone" : "Empty: denies everyone";
}

/**
 * @param permissions [{ name, detail, range, expression }]
 * @param language The language of the source: { checks, fileReference }
 * @returns { nodes }. Each parent is before its children. An ID is the position in the
 * permission ("0.1.2"), so an edit in the source keeps the IDs of most nodes.
 */
function buildGraph(permissions, language) {
	const nodes = [];

	function add(id, type, source, fields) {
		const node = Object.assign({
			id: id,
			category: CATALOG[type].category,
			icon: CATALOG[type].icon,
			title: CATALOG[type].title,
			subtitle: "",
			description: CATALOG[type].description,
			rows: [],
			comment: source.comment,
			range: source.range,
			problems: source.problems || [],
			outputs: []
		}, fields);
		if (source.alias && source.alias !== node.title) {
			node.rows.unshift({ key: "Name", value: source.alias });
		}
		nodes.push(node);
		return node;
	}

	function addCheck(id, source) {
		if (source.inverted) {
			const not = add(id, "not", { range: source.range }, { subtitle: "Inverted check" });
			not.outputs.push(addCheck(id + ".0", Object.assign({}, source, { inverted: false })).id);
			return not;
		}
		const info = Object.prototype.hasOwnProperty.call(language.checks, source.name) ? language.checks[source.name] : undefined;
		const labels = info ? info.args : [];
		const node = add(id, "custom", source, {
			icon: info ? info.icon : "symbol-key",
			title: source.name || "(No name)",
			subtitle: "Check",
			description: info ? info.description : "A check that your project supplies.",
			rows: source.args.map((value, i) => ({
				key: labels[i] || (source.args.length === 1 ? "Argument" : "Argument " + (i + 1)),
				value: value
			}))
		});
		const files = language.fileReference ? language.fileReference(source) : undefined;
		if (files) {
			node.reference = { name: source.args[0], files: files };
		}
		return node;
	}

	function addNode(id, source) {
		switch (source.kind) {
			case "check":
				return addCheck(id, source);
			case "group": {
				const node = add(id, source.mode, source, { subtitle: groupSubtitle(source) });
				if (source.returns) {
					node.rows.push({ key: "Return", value: shorten(source.returns) });
				}
				node.outputs = source.children.map((child, i) => addNode(id + "." + i, child).id);
				return node;
			}
			case "custom":
				return add(id, "custom", source, { title: source.name || "Function", subtitle: "Custom function" });
			default:
				return add(id, source.kind, source, { rows: [{ key: "Source", value: shorten(source.text) }] });
		}
	}

	permissions.forEach((permission, i) => {
		const root = add(String(i), "root", { range: permission.range }, { title: permission.name, subtitle: permission.detail });
		root.outputs.push(addNode(i + ".0", permission.expression).id);
	});
	return { nodes: nodes };
}

/**
 * The node types for the help panel: [{ name, nodes: [{ title, category, icon, description }] }]
 */
function helpGroups(checks) {
	const pick = (...names) => names.map((name) => CATALOG[name]);
	return [
		{ name: "Groups", category: "Composite", nodes: pick("any", "all", "unknown") },
		{ name: "Decorators", category: "Decorator", nodes: pick("not") },
		{
			name: "Checks",
			category: "Leaf",
			nodes: Object.keys(checks).map((name) => ({
				title: name,
				category: "Leaf",
				icon: checks[name].icon,
				description: checks[name].description
			})).concat(pick("custom"))
		},
		{ name: "Other", category: "Dynamic", nodes: pick("root", "dynamic", "invalid") }
	];
}

module.exports = { buildGraph, helpGroups };
