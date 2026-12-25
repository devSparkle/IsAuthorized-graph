const { STANDARD_CHECKS } = require("../../core/checks");
const { parse } = require("./interpreter");

// The JavaScript package has no checks of its own, but projects use the names from the documentation.
// It also has no permission files, so there is no fileReference: "File" can be anything.
module.exports = {
	id: "javascript",
	name: "JavaScript and TypeScript",
	extensions: [".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx"],
	checks: STANDARD_CHECKS,
	parse: parse
};
