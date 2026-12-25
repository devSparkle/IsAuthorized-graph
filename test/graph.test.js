const { expect, test } = require("bun:test");
const { parseCheck } = require("../src/core/notation");
const { layout } = require("../media/layout");
const { run } = require("./helpers");

test("reads the check notation", () => {
	expect(parseCheck("!Group:1:2-3")).toEqual({ name: "Group", args: ["1", "2-3"], inverted: true });
	expect(parseCheck("Staging")).toEqual({ name: "Staging", args: [], inverted: false });
	expect(parseCheck([{ code: "a:b" }, ":1"])).toEqual({ name: "{a:b}", args: ["1"], inverted: false });
});

test("makes a node for each part of a permission", () => {
	const { nodes } = run("/x/Sample.luau", "return {\"!Group:1:2\", \"File:Staff\", \"Own:1:2\", {}}").graph;
	expect(nodes.map((node) => [node.id, node.category, node.title, node.outputs.length])).toEqual([
		["0", "Root", "Sample", 1],
		["0.0", "Composite", "Any Of", 4],
		["0.0.0", "Decorator", "Not", 1],
		["0.0.0.0", "Leaf", "Group", 0],
		["0.0.1", "Leaf", "File", 0],
		["0.0.2", "Leaf", "Own", 0],
		["0.0.3", "Composite", "Any Of", 0]
	]);
	expect(nodes[3].rows).toEqual([{ key: "Group", value: "1" }, { key: "Ranks", value: "2" }]);
	expect(nodes[4].reference.files).toContain("Staff.luau");
	expect(nodes[5].rows[1].key).toBe("Argument 2");
	expect(nodes[6].subtitle).toBe("Empty: denies everyone");
});

test("a check with the name of an object method is a normal check", () => {
	expect(run("a.luau", "return {\"constructor:1\"}").graph.nodes[2].title).toBe("constructor");
});

test("warns about an unknown flag", () => {
	const { nodes } = run("a.luau", "return {\"A:1\", \"Flag:Other\"}").graph;
	expect(nodes[1].problems[0].severity).toBe("warning");
});

test("the name of an init file comes from its folder", () => {
	expect(run("/x/Staff/init.luau", "return {\"A:1\"}").permissions[0].name).toBe("Staff");
});

test("the layout has no overlaps, and keeps the order of the checks", () => {
	const text = "return {{\"A:1\", \"B:1\", \"C:1\"}, \"D:1\", {{\"E:1\", \"F:1\"}, \"!G:1\"}}\n--\nIsAuthorized({\"H:1\"})";
	const { nodes } = run("/permissions/a.luau", text).graph;
	const boxes = [...layout(nodes, (node) => ({ width: 200, height: 50 + node.rows.length * 20 })).entries()];
	for (const [id, a] of boxes) {
		for (const [other, b] of boxes) {
			const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
			expect(id === other || apart).toBe(true);
		}
	}
	const byId = new Map(boxes);
	for (const node of nodes) {
		const left = node.outputs.map((id) => byId.get(id).x);
		expect(left).toEqual(left.slice().sort((a, b) => a - b));
	}
});
