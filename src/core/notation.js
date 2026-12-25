/*
	The notation of a check string is the same in all languages:
	an optional "!", the check name, then the arguments, with ":" between them.
*/

/**
 * @param parts The text: a string, or a list of strings and { code } objects. The text of a
 * { code } object is never split, because its value is only known at run time.
 * @returns { name, args, inverted }
 */
function parseCheck(parts) {
	const list = (typeof parts === "string" ? [parts] : parts).slice();
	let inverted = false;
	if (typeof list[0] === "string" && list[0].startsWith("!")) {
		inverted = true;
		list[0] = list[0].slice(1);
	}
	const segments = [""];
	for (const part of list) {
		if (typeof part !== "string") {
			segments[segments.length - 1] += "{" + part.code + "}";
			continue;
		}
		const split = part.split(":");
		segments[segments.length - 1] += split[0];
		segments.push(...split.slice(1));
	}
	return { name: segments[0], args: segments.slice(1), inverted: inverted };
}

module.exports = { parseCheck };
