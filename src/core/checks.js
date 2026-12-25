/*
	The checks that the IsAuthorized documentation describes. They give a node its icon, the names
	of its arguments and its help text. A language can change or add checks (see "checks" in
	src/languages/index.js). A check that is not in a list still shows, with a default icon.

	Icons are codicon names. See https://microsoft.github.io/vscode-codicons/
*/

const STANDARD_CHECKS = {
	User: {
		icon: "person",
		args: ["User IDs"],
		description: "Passes if the user has one of these user IDs."
	},
	UserInGame: {
		icon: "person-add",
		args: ["User IDs"],
		description: "Passes if a user with one of these user IDs is in the game."
	},
	Group: {
		icon: "organization",
		args: ["Group", "Ranks"],
		description: "Passes if the user is in the group. With ranks, the user must also have one of the ranks. 1,2 is a list, 1-3 is a range, and 130- is rank 130 or higher."
	},
	Team: {
		icon: "shield",
		args: ["Team"],
		description: "Passes if the player is in the team. The team can be an abbreviation."
	},
	Gamepass: {
		icon: "credit-card",
		args: ["Gamepass ID"],
		description: "Passes if the user owns the gamepass."
	},
	RunService: {
		icon: "server-process",
		args: ["Function"],
		description: "Passes if this function of RunService returns true, for example IsStudio or IsServer."
	},
	File: {
		icon: "type-hierarchy",
		args: ["File"],
		description: "Passes if the permission file with this name passes."
	}
};

module.exports = { STANDARD_CHECKS };
