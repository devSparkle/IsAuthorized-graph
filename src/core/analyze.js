/*
	The full path from source text to graph. It has no VS Code code, so the tests and other
	tools can use it.
*/

const { some } = require("./model");
const { attachComments } = require("./comments");
const { buildGraph } = require("./graph");

// A module with this name takes its name from its folder
const INDEX_NAMES = new Set(["init", "index"]);

function moduleName(path) {
	const parts = path.replace(/\\/g, "/").split("/");
	const base = parts.pop().replace(/\.[^.]+$/, "");
	return INDEX_NAMES.has(base) && parts.length > 0 && parts[parts.length - 1] !== "" ? parts[parts.length - 1] : base;
}

const isDecision = (node) => node.kind === "check" || node.kind === "custom";

/**
 * Languages report all values that can be a permission. This removes the ones that are clearly
 * different data, for example a module that returns a table of settings.
 */
function isPermission(permission) {
	const expression = permission.expression;
	if (expression.kind !== "group") {
		return expression.kind === "check";
	}
	if (permission.source === "call") {
		return true;
	}
	if (permission.source === "declaration") {
		return some(expression, isDecision);
	}
	return expression.mode !== "any"
		|| (expression.unknownKeys.length === 0 && (expression.children.length === 0 || some(expression, isDecision)));
}

/**
 * True if the permission has the notation of IsAuthorized in it. A list of names, or an empty
 * list, can be a permission file, but can also be other data.
 */
function isCertain(permission, path) {
	return permission.source !== "module"
		|| /permission/i.test(path)
		|| some(permission.expression, (node) => (node.kind === "check" && node.args.length > 0) || node.mode === "all");
}

function lineAt(text, offset) {
	let line = 1;
	for (let i = text.indexOf("\n"); i !== -1 && i < offset; i = text.indexOf("\n", i + 1)) {
		line++;
	}
	return line;
}

/**
 * Reads the permissions in a source text.
 * @param options { functionNames: names of functions that get a permission as their first argument }
 * @returns { permissions, graph, certain }
 * @throws LanguageError if the source has a syntax error
 */
function analyze(language, text, path, options) {
	const parsed = language.parse(text, { path: path, functionNames: (options && options.functionNames) || [] });
	const seen = new Set();
	const permissions = parsed.permissions
		.filter((permission) => {
			// A variable that a call uses is the same permission as its declaration
			const key = permission.expression.range.join("-");
			if (seen.has(key) || !isPermission(permission)) {
				return false;
			}
			seen.add(key);
			return true;
		})
		.sort((a, b) => a.expression.range[0] - b.expression.range[0]);
	for (const permission of permissions) {
		const isModule = permission.source === "module";
		permission.name = isModule ? moduleName(path) : permission.name;
		permission.detail = (isModule ? "Permission file" : permission.source === "call" ? "Function call" : "Variable")
			+ ", line " + lineAt(text, permission.range[0]);
		attachComments(permission.expression, text, parsed.comments);
	}
	return {
		permissions: permissions,
		graph: buildGraph(permissions, language),
		certain: permissions.some((permission) => isCertain(permission, path))
	};
}

module.exports = { analyze };
