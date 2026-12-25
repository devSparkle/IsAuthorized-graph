/*
	Finds the permissions in JavaScript and TypeScript source and changes them into the model.
	It never runs the source. Values that need the source to run become "dynamic" nodes.
*/

const model = require("../../core/model");

const PACKAGE = "isauthorized";
const FUNCTION_NAMES = ["isAuthorized"];
const PERMISSION_NAME = /permissions?$/i;
const CHANGE_METHODS = new Set(["push", "unshift", "splice", "pop", "shift", "reverse", "sort", "fill"]);
const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "ObjectMethod", "ClassMethod", "ClassPrivateMethod"]);
const SCOPES = new Set([...FUNCTIONS, "Program", "BlockStatement", "ForStatement", "ForInStatement", "ForOfStatement", "SwitchStatement", "CatchClause"]);
// Syntax that does not change the value
const WRAPPERS = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "TSTypeAssertion", "ParenthesizedExpression"]);
// A parameter decorator before an array pattern
const PATTERN_DECORATOR = /@[\w.]+\([^()]*\)(?=\s*\[)/g;
const MAX_DEPTH = 50;

function parseSource(text, path) {
	// The parser is large, so load it only for the first file
	const { parse } = require("@babel/parser");
	const plugins = ["decorators-legacy"];
	if (/\.([cm]?ts|tsx)$/i.test(path)) {
		plugins.push("typescript");
	}
	if (!/\.[cm]?ts$/i.test(path)) {
		plugins.push("jsx");
	}
	const settings = {
		sourceType: "unambiguous",
		allowReturnOutsideFunction: true,
		allowAwaitOutsideFunction: true,
		allowUndeclaredExports: true,
		errorRecovery: true,
		plugins: plugins
	};
	// Babel reads "@Context() [interaction]" as an index of the decorator, but TypeScript does not.
	// Spaces in place of these decorators keep all positions in the text correct.
	const withoutDecorators = text.replace(PATTERN_DECORATOR, (decorator) => decorator.replace(/[^\r\n]/g, " "));
	try {
		try {
			return parse(text, settings);
		} catch (error) {
			if (withoutDecorators === text) {
				throw error;
			}
			return parse(withoutDecorators, settings);
		}
	} catch (error) {
		throw new model.LanguageError(error.message.replace(/ \(\d+:\d+\)$/, ""), error.pos);
	}
}

/**
 * Calls visit(node, parents) for all nodes, in the order of the source.
 */
function walkTree(node, visit, parents) {
	visit(node, parents);
	const inner = parents.concat(node);
	for (const key of Object.keys(node)) {
		if (key === "loc" || key === "extra" || key.endsWith("Comments")) {
			continue;
		}
		const value = node[key];
		for (const child of Array.isArray(value) ? value : [value]) {
			if (child && typeof child.type === "string") {
				walkTree(child, visit, inner);
			}
		}
	}
}

function unwrap(node) {
	while (WRAPPERS.has(node.type)) {
		node = node.expression;
	}
	return node;
}

// The name of a variable or property: X, a.X, a["X"], or { X: ... }
function nameOf(node) {
	switch (node && node.type) {
		case "Identifier":
		case "PrivateName":
			return node.name || node.id.name;
		case "StringLiteral":
			return node.value;
		case "MemberExpression":
		case "OptionalMemberExpression":
			return !node.computed || node.property.type === "StringLiteral" ? nameOf(node.property) : undefined;
		default:
			return undefined;
	}
}

function hasPermissionsType(node) {
	const type = node && node.type === "TSTypeAnnotation" ? node.typeAnnotation : node;
	if (!type || type.type !== "TSTypeReference") {
		return false;
	}
	const name = type.typeName.type === "TSQualifiedName" ? type.typeName.right : type.typeName;
	return name.name === "Permissions";
}

function parse(text, options) {
	const file = parseSource(text, options.path);
	const functionNames = new Set(FUNCTION_NAMES.concat(options.functionNames).map((name) => name.toLowerCase()));
	const rangeOf = (node) => [node.start, node.end];
	const textOf = (node) => text.slice(node.start, node.end);

	// ---------------------------------------------------------------
	// Variables

	const variables = new Map();
	const changes = [];
	// Names that the package import has in this file
	const factories = new Set();
	const flags = new Set(["Flag"]);

	function declare(name, scope, value) {
		if (!variables.has(name)) {
			variables.set(name, []);
		}
		variables.get(name).push({ scope: scope, value: value });
	}

	// All names in a pattern, for example { a, b: [c] }. Their values are not known.
	function declarePattern(pattern, scope) {
		if (!pattern) {
			return;
		}
		switch (pattern.type) {
			case "Identifier":
				declare(pattern.name, scope, undefined);
				break;
			case "ObjectPattern":
				pattern.properties.forEach((property) => declarePattern(property.value || property.argument, scope));
				break;
			case "ArrayPattern":
				pattern.elements.forEach((element) => declarePattern(element, scope));
				break;
			case "AssignmentPattern":
				declarePattern(pattern.left, scope);
				break;
			case "RestElement":
				declarePattern(pattern.argument, scope);
				break;
			case "TSParameterProperty":
				declarePattern(pattern.parameter, scope);
				break;
		}
	}

	function collect(node, parents) {
		const scope = parents.filter((parent) => SCOPES.has(parent.type)).pop();
		if (FUNCTIONS.has(node.type)) {
			node.params.forEach((param) => declarePattern(param, node));
			if (node.type === "FunctionDeclaration" && node.id) {
				declare(node.id.name, scope, node);
			}
		} else if (node.type === "VariableDeclarator") {
			const parent = parents[parents.length - 2];
			const isLoop = parent && (parent.type === "ForInStatement" || parent.type === "ForOfStatement");
			if (node.id.type === "Identifier" && node.init && !isLoop) {
				declare(node.id.name, scope, node.init);
			} else {
				declarePattern(node.id, scope);
			}
		} else if (node.type === "CatchClause") {
			declarePattern(node.param, node);
		} else if (node.type === "ImportDeclaration") {
			for (const specifier of node.specifiers) {
				const imported = specifier.type === "ImportDefaultSpecifier" ? "default" : nameOf(specifier.imported);
				declare(specifier.local.name, scope, undefined);
				if (node.source.value === PACKAGE && imported === "default") {
					factories.add(specifier.local.name);
				} else if (node.source.value === PACKAGE && imported === "Flag") {
					flags.add(specifier.local.name);
				}
			}
		} else if (node.type === "AssignmentExpression") {
			let target = node.left;
			while (target.type === "MemberExpression") {
				target = target.object;
			}
			if (target.type === "Identifier") {
				changes.push({ name: target.name, node: node });
			}
		} else if (node.type === "CallExpression" && node.callee.type === "MemberExpression"
			&& node.callee.object.type === "Identifier" && CHANGE_METHODS.has(nameOf(node.callee))) {
			changes.push({ name: node.callee.object.name, node: node });
		}
	}

	// The variable with this name in the smallest scope around a position
	function findVariable(name, position) {
		return (variables.get(name) || [])
			.filter((variable) => variable.scope.start <= position && position <= variable.scope.end)
			.sort((a, b) => (a.scope.end - a.scope.start) - (b.scope.end - b.scope.start))[0];
	}

	// ---------------------------------------------------------------
	// Expressions

	const dynamic = (node) => model.dynamic(textOf(node), rangeOf(node));

	function read(outer, depth) {
		const node = unwrap(outer);
		if (depth > MAX_DEPTH) {
			return dynamic(node);
		}
		switch (node.type) {
			case "StringLiteral":
			case "TemplateLiteral":
			case "BinaryExpression": {
				const parts = readParts(node);
				return parts && parts.some((part) => typeof part === "string") ? model.check(parts, rangeOf(node)) : dynamic(node);
			}
			case "ArrayExpression":
				return model.group(readItems(node, depth), rangeOf(node));
			case "ArrowFunctionExpression":
			case "FunctionExpression":
				return model.custom(node.id ? node.id.name : undefined, rangeOf(node));
			case "Identifier":
				return node.name === "undefined" ? readLiteral(node) : readVariable(node, depth) || dynamic(node);
			case "MemberExpression":
				// The enum of the package: Flag.RequireAll
				return node.object.type === "Identifier" && flags.has(node.object.name) && nameOf(node) === "RequireAll"
					? model.check(["Flag:RequireAll"], rangeOf(node))
					: dynamic(node);
			case "CallExpression":
				return isFreeze(node) ? read(node.arguments[0], depth + 1) : dynamic(node);
			case "NullLiteral":
			case "BooleanLiteral":
			case "NumericLiteral":
			case "ObjectExpression":
				return readLiteral(node);
			default:
				return dynamic(node);
		}
	}

	function isFreeze(node) {
		return node.callee.type === "MemberExpression" && nameOf(node.callee.object) === "Object"
			&& nameOf(node.callee) === "freeze" && node.arguments.length === 1 && node.arguments[0].type !== "SpreadElement";
	}

	function readLiteral(node) {
		const passes = node.type === "NullLiteral" || node.type === "Identifier"
			|| node.value === false || node.value === 0;
		return model.invalid(textOf(node), rangeOf(node), passes
			? "IsAuthorized treats this value as no permission, which always passes."
			: "This value is not a permission. IsAuthorized gives an error for it.");
	}

	// The text of a string as parts for the notation, or undefined if it is not a string
	function readParts(outer) {
		const node = unwrap(outer);
		if (node.type === "StringLiteral") {
			return [node.value];
		}
		if (node.type === "TemplateLiteral") {
			const parts = [];
			node.quasis.forEach((quasi, i) => {
				const value = quasi.value.cooked === undefined || quasi.value.cooked === null ? quasi.value.raw : quasi.value.cooked;
				if (value !== "" || node.quasis.length === 1) {
					parts.push(value);
				}
				if (node.expressions[i]) {
					parts.push({ code: textOf(node.expressions[i]) });
				}
			});
			return parts;
		}
		if (node.type === "BinaryExpression" && node.operator === "+") {
			return [node.left, node.right].flatMap((side) => readParts(side) || [{ code: textOf(side) }]);
		}
		return undefined;
	}

	function readItems(array, depth) {
		return array.elements.flatMap((element, i) => {
			if (!element) {
				return [model.invalid("(empty)", rangeOf(array), "Item " + (i + 1) + " is empty. IsAuthorized treats it as no permission, which always passes.")];
			}
			if (element.type !== "SpreadElement") {
				return [read(element, depth + 1)];
			}
			const list = findArray(element.argument);
			return list && depth < MAX_DEPTH ? readItems(list, depth + 1) : [dynamic(element)];
		});
	}

	// The array that a spread adds, if the source does not change it
	function findArray(outer) {
		const node = unwrap(outer);
		if (node.type === "ArrayExpression") {
			return node;
		}
		const variable = node.type === "Identifier" ? findVariable(node.name, node.start) : undefined;
		const value = variable && variable.value ? unwrap(variable.value) : undefined;
		return value && value.type === "ArrayExpression" && !findChange(node.name, variable) ? value : undefined;
	}

	function findChange(name, variable) {
		return changes.find((change) => change.name === name && findVariable(name, change.node.start) === variable);
	}

	function readVariable(node, depth) {
		const variable = findVariable(node.name, node.start);
		if (!variable || !variable.value) {
			return undefined;
		}
		if (variable.value.type === "FunctionDeclaration") {
			return model.custom(node.name, rangeOf(variable.value));
		}
		const change = findChange(node.name, variable);
		const result = read(variable.value, depth + 1);
		if (result.kind === "dynamic" || (change && result.kind !== "group")) {
			return undefined;
		}
		if (result.kind === "custom") {
			result.name = node.name;
			return result;
		}
		if (change) {
			const extra = dynamic(change.node);
			extra.problems.push(model.problem("info", "The source changes \"" + node.name + "\" at run time, so the graph can be incomplete."));
			result.children.push(extra);
		}
		result.alias = node.name;
		return result;
	}

	// ---------------------------------------------------------------
	// Places that have a permission

	const declarations = [];
	const calls = [];

	// In JavaScript, only an array is a permission. IsAuthorized does not accept a string.
	function add(list, source, name, place, value) {
		const expression = value ? read(value, 0) : undefined;
		if (expression && expression.kind === "group") {
			list.push({ source: source, name: name, range: rangeOf(place), expression: expression });
		}
	}

	function isPermissionFunction(callee) {
		const name = nameOf(callee);
		if (name && functionNames.has(name.toLowerCase())) {
			return true;
		}
		// const can = IsAuthorized({ checks })
		const variable = callee.type === "Identifier" ? findVariable(callee.name, callee.start) : undefined;
		const value = variable && variable.value ? unwrap(variable.value) : undefined;
		return value !== undefined && value.type === "CallExpression" && value.callee.type === "Identifier" && factories.has(value.callee.name);
	}

	function find(node) {
		switch (node.type) {
			case "ExportDefaultDeclaration":
				add(declarations, "module", undefined, node, node.declaration);
				break;
			case "AssignmentExpression":
				if (textOf(node.left) === "module.exports") {
					add(declarations, "module", undefined, node.left, node.right);
				} else if (PERMISSION_NAME.test(nameOf(node.left) || "")) {
					add(declarations, "declaration", nameOf(node.left), node.left, node.right);
				}
				break;
			case "VariableDeclarator": {
				const typed = hasPermissionsType(node.id.typeAnnotation)
					|| (node.init && WRAPPERS.has(node.init.type) && hasPermissionsType(node.init.typeAnnotation));
				if (node.id.type === "Identifier" && (typed || PERMISSION_NAME.test(node.id.name))) {
					add(declarations, "declaration", node.id.name, node.id, node.init);
				}
				break;
			}
			case "ObjectProperty":
			case "ClassProperty": {
				const name = node.computed ? undefined : nameOf(node.key);
				if (name && (PERMISSION_NAME.test(name) || hasPermissionsType(node.typeAnnotation))) {
					add(declarations, "declaration", name, node.key, node.value);
				}
				break;
			}
			case "CallExpression":
			case "OptionalCallExpression":
				// The expression of a decorator is also a call: @IsAuthorized([...])
				if (node.arguments.length > 0 && node.arguments[0].type !== "SpreadElement" && isPermissionFunction(node.callee)) {
					add(calls, "call", nameOf(node.callee), node.callee, node.arguments[0]);
				}
				break;
		}
	}

	walkTree(file.program, collect, []);
	walkTree(file.program, find, []);
	return {
		permissions: declarations.concat(calls),
		comments: (file.comments || []).map((comment) => ({ text: comment.value, range: rangeOf(comment) }))
	};
}

module.exports = { parse };
