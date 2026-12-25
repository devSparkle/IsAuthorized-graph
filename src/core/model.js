/*
	The language-neutral model of a permission. Each language in src/languages changes its source
	text into this model. All other code (graph, validation, editor) only uses this model.

	A node has one of these kinds:
	- "group":   a list of permissions. mode is "any" (one must pass), "all" (Flag:RequireAll),
	             or "unknown" (the source calculates the mode at run time).
	- "check":   a check string, for example "!Group:1:200-255". See notation.js.
	- "custom":  a function in the source that makes the decision.
	- "dynamic": a permission that only exists at run time, for example the result of a call.
	- "invalid": a value that is not a permission.

	range is [start, end], as offsets in the source text. problems is a list of { severity, message },
	where severity is "error", "warning" or "info".
*/

const { parseCheck } = require("./notation");

const FLAG = "Flag";
const REQUIRE_ALL = "RequireAll";

/**
 * A syntax error in the source. The editor keeps the last graph and shows the message.
 */
class LanguageError extends Error {
	constructor(message, offset) {
		super(message);
		this.name = "LanguageError";
		this.offset = offset || 0;
	}
}

function problem(severity, message) {
	return { severity: severity, message: message };
}

/**
 * Makes a check from its text. parts is a list of strings and { code } objects.
 * A { code } object is an expression in the string, for example in `User:{UserId}`.
 */
function check(parts, range) {
	const parsed = parseCheck(parts);
	return {
		kind: "check",
		name: parsed.name,
		args: parsed.args,
		inverted: parsed.inverted,
		range: range,
		problems: parsed.name === "" ? [problem("error", "This check has no name.")] : []
	};
}

/**
 * Makes a group from its items. Flags are items of the source, but not of the group:
 * "Flag:RequireAll" sets the mode, and IsAuthorized ignores all other flags.
 *
 * options:
 * - mode: the mode from a different syntax than a flag, for example "RequireAll = true" in Luau.
 * - returns: the text of the data that the group returns.
 * - unknownKeys: named keys in the source that a permission does not have.
 */
function group(items, range, options) {
	const settings = options || {};
	const result = {
		kind: "group",
		mode: settings.mode || "any",
		children: [],
		returns: settings.returns,
		unknownKeys: settings.unknownKeys || [],
		range: range,
		problems: []
	};
	for (const item of items) {
		if (item.kind !== "check" || item.name !== FLAG) {
			result.children.push(item);
		} else if (item.args[0] === REQUIRE_ALL && !item.inverted) {
			result.mode = "all";
		} else {
			const text = (item.inverted ? "!" : "") + [FLAG].concat(item.args).join(":");
			result.problems.push(problem("warning", "IsAuthorized ignores the flag \"" + text + "\"."));
		}
	}
	for (const key of result.unknownKeys) {
		result.problems.push(problem("warning", "IsAuthorized ignores the key \"" + key + "\"."));
	}
	return result;
}

function custom(name, range) {
	return { kind: "custom", name: name, range: range, problems: [] };
}

function dynamic(text, range) {
	return { kind: "dynamic", text: text, range: range, problems: [] };
}

function invalid(text, range, message, severity) {
	return { kind: "invalid", text: text, range: range, problems: [problem(severity || "error", message)] };
}

/**
 * Calls visit(node) for a node and all nodes in it.
 */
function walk(node, visit) {
	visit(node);
	for (const child of node.children || []) {
		walk(child, visit);
	}
}

function some(node, test) {
	return test(node) || (node.children || []).some((child) => some(child, test));
}

module.exports = { LanguageError, problem, check, group, custom, dynamic, invalid, walk, some };
