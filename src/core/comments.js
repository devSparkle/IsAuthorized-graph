/*
	A comment at the end of a line often says who or what a check is for:
		"User:1",	--/ Roblox
	This puts such a comment on the node that it is about.
*/

const { walk } = require("./model");

function clean(text) {
	return text.replace(/^[\s/*!-]+/, "").replace(/[\s*]+$/, "").replace(/\s+/g, " ");
}

/**
 * Only commas and spaces can be between a node and its comment, on the same line.
 */
function attachComments(root, text, comments) {
	const nodes = [];
	walk(root, (node) => nodes.push(node));
	for (const comment of comments) {
		// If more than one node ends here, walk finds the outer node first
		const target = nodes.find((node) => node.range[1] <= comment.range[0]
			&& /^[ \t,;]*$/.test(text.slice(node.range[1], comment.range[0])));
		const content = clean(comment.text);
		if (target && content !== "") {
			target.comment = target.comment ? target.comment + " " + content : content;
		}
	}
}

module.exports = { attachComments };
