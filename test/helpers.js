const { analyze } = require("../src/core/analyze");
const { languageForPath } = require("../src/languages");

function run(path, text, options) {
	return analyze(languageForPath(path), text, path, options);
}

// A short text form of a node, so that all languages can use the same expected results
function outline(node) {
	switch (node.kind) {
		case "group":
			return node.mode + "(" + node.children.map(outline).join(", ") + ")";
		case "check":
			return (node.inverted ? "!" : "") + [node.name].concat(node.args).join(":");
		case "custom":
			return "fn " + (node.name || "?");
		default:
			return node.kind + " " + node.text;
	}
}

function outlines(path, text, options) {
	return run(path, text, options).permissions.map((permission) => outline(permission.expression));
}

module.exports = { run, outline, outlines };
