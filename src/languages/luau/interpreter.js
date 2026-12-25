/*
	Finds the permissions in Luau source and changes them into the model. It never runs the source.
	Values that need the source to run become "dynamic" nodes.
*/

const model = require("../../core/model");
const { tokenize } = require("./lexer");
const { findStructure } = require("./structure");

const FUNCTION_NAMES = ["IsAuthorized", "GetAuthorizationChangedSignal", "GetUnlockPath"];
const PERMISSION_NAME = /permissions?$/i;
const DELIMITERS = new Set([",", ";", ")", "}", "]"]);
const LITERALS = new Set(["nil", "true", "false"]);
const MAX_DEPTH = 50;

function parse(text, options) {
	const { tokens, comments } = tokenize(text);
	const { match, scopes, variables } = findStructure(tokens);
	const functionNames = new Set(FUNCTION_NAMES.concat(options.functionNames));

	const is = (i, value) => tokens[i] !== undefined && tokens[i].type !== "string" && tokens[i].value === value;
	const isName = (i) => tokens[i] !== undefined && tokens[i].type === "name";
	const isString = (i) => tokens[i] !== undefined && tokens[i].type === "string";
	const rangeOf = (from, to) => [tokens[from].start, tokens[Math.max(from, to - 1)].end];
	const textOf = (from, to) => text.slice(...rangeOf(from, to));

	// ---------------------------------------------------------------
	// Variables

	function findVariable(name, at) {
		for (let scope = scopes[at]; scope; scope = scope.parent) {
			const found = (variables.get(name) || []).filter((variable) => variable.scope === scope && variable.from < at);
			if (found.length > 0) {
				return found[found.length - 1];
			}
		}
		return undefined;
	}

	/**
	 * Finds a statement that changes a variable after its declaration, for example
	 * table.insert(Users, ...), Users.RequireAll = true, Users[1] = ... or Users = ...
	 * @returns [from, to] as token indexes, or undefined
	 */
	function findChange(name, variable) {
		for (let i = variable.value + 1; i < tokens.length; i++) {
			if (!isName(i) || tokens[i].value !== name || is(i - 1, ".") || is(i - 1, ":") || findVariable(name, i) !== variable) {
				continue;
			}
			if (is(i - 1, "(") && isName(i - 2) && is(i - 3, ".") && is(i - 4, "table") && ["insert", "remove", "clear", "move"].includes(tokens[i - 2].value)) {
				return [i - 4, match.get(i - 1) + 1];
			}
			// "local Name" makes a new variable
			if (is(i - 1, "local") || is(i - 1, "const")) {
				continue;
			}
			// function Module.Name() ... end
			if (is(i - 1, "function")) {
				return [i - 1, match.get(i - 1) + 1];
			}
			let after = i + 1;
			while (is(after, ".") || is(after, "[")) {
				after = is(after, ".") ? after + 2 : match.get(after) + 1;
			}
			// "{ Users = ... }" is a table key, not a change
			const inTable = after === i + 1 && (is(i - 1, "{") || is(i - 1, ",") || is(i - 1, ";"));
			if (is(after, "=") && !inTable) {
				return [i, expressionEnd(after + 1)];
			}
		}
		return undefined;
	}

	// ---------------------------------------------------------------
	// Expressions

	// The token after one value: a name with its calls and indexes, a table, a function or a literal
	function valueEnd(i) {
		while (is(i, "not") || is(i, "-") || is(i, "#")) {
			i++;
		}
		if (tokens[i].type === "eof") {
			return i;
		}
		if (is(i, "if")) {
			// The keyword "else" closes an if-expression, and its last value comes after it
			for (let at = i + 1; at < match.get(i); at++) {
				if (is(at, "if") && match.has(at)) {
					at = match.get(at);
				}
			}
			return expressionEnd(match.get(i) + 1);
		}
		i = match.has(i) ? match.get(i) + 1 : i + 1;
		for (;;) {
			if ((is(i, ".") || is(i, ":")) && isName(i + 1)) {
				i += 2;
			} else if (is(i, "(") || is(i, "[") || is(i, "{")) {
				i = match.get(i) + 1;
			} else if (isString(i)) {
				i++;
			} else {
				return i;
			}
		}
	}

	const isOperator = (i) => is(i, "and") || is(i, "or")
		|| (tokens[i].type === "op" && !DELIMITERS.has(tokens[i].value) && ![".", ":", "(", "[", "{", "="].includes(tokens[i].value));

	/**
	 * The token after an expression. If operators is given, it gets the index of each operator.
	 */
	function expressionEnd(i, operators) {
		i = valueEnd(i);
		while (isOperator(i)) {
			if (operators) {
				operators.push(i);
			}
			i = valueEnd(i + 1);
		}
		return i;
	}

	/**
	 * Reads the expression at token i. In a list, a string is a check. Otherwise ("sift"), a string
	 * is one of the forms of SiftPermissions: "&A;B", "$A;B" or the name of a permission file.
	 */
	function read(i, sift, depth) {
		const operators = [];
		const end = expressionEnd(i, operators);
		// A type cast does not change the value
		const cast = operators.findIndex((at) => is(at, "::"));
		const valueStop = cast === -1 ? end : operators[cast];
		const used = cast === -1 ? operators : operators.slice(0, cast);
		const dynamic = () => model.dynamic(textOf(i, end), rangeOf(i, end));

		if (depth > MAX_DEPTH) {
			return dynamic();
		}
		if (used.length > 0) {
			return (!sift && readConcatenation(i, valueStop, used)) || dynamic();
		}
		if (is(i, "(") && match.get(i) === valueStop - 1) {
			return read(i + 1, sift, depth + 1);
		}
		if (is(i, "table") && is(i + 1, ".") && is(i + 2, "freeze") && is(i + 3, "(") && match.get(i + 3) === valueStop - 1) {
			return read(i + 4, sift, depth + 1);
		}
		if (is(i, "{") && match.get(i) === valueStop - 1) {
			return readTable(i, depth);
		}
		if (is(i, "function") && match.get(i) === valueStop - 1) {
			return model.custom(undefined, rangeOf(i, valueStop));
		}
		if (valueStop !== i + 1) {
			return dynamic();
		}
		if (isString(i)) {
			return sift ? readSifted(i) : model.check(tokens[i].parts, rangeOf(i, i + 1));
		}
		if (isName(i)) {
			return readVariable(i, sift, depth) || dynamic();
		}
		if (tokens[i].type === "number" || LITERALS.has(tokens[i].value)) {
			return readLiteral(i);
		}
		return dynamic();
	}

	function readLiteral(i) {
		const value = tokens[i].value;
		if (value === "nil") {
			return model.invalid(value, rangeOf(i, i + 1), "IsAuthorized stops at nil, so it ignores all items after it.", "warning");
		}
		if (value === "false") {
			return model.invalid(value, rangeOf(i, i + 1), "IsAuthorized treats false as no permission, which always passes.");
		}
		return model.invalid(value, rangeOf(i, i + 1), "This value is not a permission. IsAuthorized gives an error for it.");
	}

	// "User:" .. UserId
	function readConcatenation(i, end, operators) {
		if (!operators.every((at) => is(at, ".."))) {
			return undefined;
		}
		const starts = [i].concat(operators.map((at) => at + 1));
		const parts = [];
		let hasString = false;
		starts.forEach((from, index) => {
			const to = index < operators.length ? operators[index] : end;
			if (isString(from) && to === from + 1) {
				hasString = true;
				parts.push(...tokens[from].parts);
			} else {
				parts.push({ code: textOf(from, to) });
			}
		});
		return hasString ? model.check(parts, rangeOf(i, end)) : undefined;
	}

	// The string forms of SiftPermissions. The items of the string get their own ranges if possible.
	function readSifted(i) {
		const parts = tokens[i].parts;
		const range = rangeOf(i, i + 1);
		if (parts.length !== 1 || typeof parts[0] !== "string") {
			return model.dynamic(textOf(i, i + 1), range);
		}
		const value = parts[0];
		if (value[0] !== "&" && value[0] !== "$") {
			return model.check(["File:", value], range);
		}
		const plain = text.slice(range[0] + 1, range[1] - 1) === value;
		let at = range[0] + 2;
		const items = value.slice(1).split(";").map((item) => {
			const itemRange = plain ? [at, at + item.length] : range;
			at += item.length + 1;
			return model.check([item], itemRange);
		});
		return model.group(items, range, { mode: value[0] === "&" ? "all" : "any" });
	}

	function readVariable(i, sift, depth) {
		const name = tokens[i].value;
		const variable = findVariable(name, i);
		if (!variable || variable.opaque) {
			return undefined;
		}
		if (is(variable.value, "function")) {
			return model.custom(name, rangeOf(variable.value, match.get(variable.value) + 1));
		}
		const change = findChange(name, variable);
		const result = read(variable.value, sift, depth + 1);
		if (result.kind === "dynamic") {
			return undefined;
		}
		if (result.kind === "custom") {
			result.name = name;
			return change ? undefined : result;
		}
		if (change) {
			if (result.kind !== "group") {
				return undefined;
			}
			const node = model.dynamic(textOf(...change), rangeOf(...change));
			node.problems.push(model.problem("info", "The source changes \"" + name + "\" at run time, so the graph can be incomplete."));
			result.children.push(node);
		}
		result.alias = name;
		return result;
	}

	function readTable(start, depth) {
		const end = match.get(start);
		const items = [];
		const options = { unknownKeys: [] };
		for (let i = start + 1; i < end; i++) {
			let key;
			let value = i;
			if (isName(i) && is(i + 1, "=")) {
				key = tokens[i].value;
				value = i + 2;
			} else if (is(i, "[") && is(match.get(i) + 1, "=")) {
				const close = match.get(i);
				value = close + 2;
				if (close === i + 2 && isString(i + 1)) {
					key = tokens[i + 1].parts[0];
				} else if (close !== i + 2 || tokens[i + 1].type !== "number") {
					key = textOf(i, close + 1);
				}
			}
			const next = Math.min(expressionEnd(value), end);
			if (key === "RequireAll") {
				options.mode = next !== value + 1 || isName(value) ? "unknown" : (is(value, "false") || is(value, "nil") ? "any" : "all");
			} else if (key === "Return") {
				options.returns = textOf(value, next);
			} else if (key !== undefined) {
				options.unknownKeys.push(String(key));
			} else {
				items.push(read(value, false, depth + 1));
			}
			// The loop then goes over the "," or ";"
			i = next;
		}
		return model.group(items, rangeOf(start, end + 1), options);
	}

	// ---------------------------------------------------------------
	// Places that have a permission

	const permissions = [];

	function add(source, name, at, value) {
		const expression = read(value, true, 0);
		if (expression.kind !== "dynamic" && expression.kind !== "invalid") {
			permissions.push({ source: source, name: name, range: [tokens[at].start, tokens[at].end], expression: expression });
		}
	}

	const moduleScope = scopes[0];

	for (let i = 0; i < tokens.length; i++) {
		if (!isName(i) || !PERMISSION_NAME.test(tokens[i].value)) {
			continue;
		}
		const variable = (variables.get(tokens[i].value) || []).find((other) => !other.opaque && (is(i - 1, "local") || is(i - 1, "const")) && other.from > i && other.scope === scopes[i]);
		const value = is(i + 1, "=") ? i + 2 : variable ? variable.value : -1;
		// A plain string is probably different data, for example a title
		if (is(value, "{") || is(value, "table") || (isString(value) && /^[&$]/.test(String(tokens[value].parts[0])))) {
			add("declaration", tokens[i].value, i, value);
		}
	}
	for (let i = 0; i < tokens.length - 1; i++) {
		if (is(i, "return") && scopes[i] === moduleScope) {
			if (isString(i + 1) || is(i + 1, "{") || is(i + 1, "(") || isName(i + 1)) {
				add("module", undefined, i, i + 1);
			}
		} else if (isName(i) && functionNames.has(tokens[i].value) && !is(i - 1, "function")) {
			if (is(i + 1, "(") && !is(i + 2, ")")) {
				add("call", tokens[i].value, i, i + 2);
			} else if (is(i + 1, "{") || isString(i + 1)) {
				add("call", tokens[i].value, i, i + 1);
			}
		}
	}
	return { permissions: permissions, comments: comments };
}

module.exports = { parse };
